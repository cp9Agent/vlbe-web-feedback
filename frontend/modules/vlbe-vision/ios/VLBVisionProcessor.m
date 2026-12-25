// VlBΞ Vision for iOS: a WebRTC VideoFrameProcessor. Each camera frame is processed with Core Image on the GPU
// (Metal) and handed back to WebRTC *before* encoding, so the LiveKit track viewers receive carries every effect.
// Person mask + face landmarks come from Apple's Vision framework on a background queue (never blocks a frame).
#import <Foundation/Foundation.h>
#import <CoreImage/CoreImage.h>
#import <CoreVideo/CoreVideo.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#import <Vision/Vision.h>

#if __has_include(<livekit_react_native_webrtc/ProcessorProvider.h>)
#import <livekit_react_native_webrtc/ProcessorProvider.h>
#define VLB_WEBRTC 1
#elif __has_include(<livekit-react-native-webrtc/ProcessorProvider.h>)
#import <livekit-react-native-webrtc/ProcessorProvider.h>
#define VLB_WEBRTC 1
#elif __has_include("ProcessorProvider.h")
#import "ProcessorProvider.h"
#define VLB_WEBRTC 1
#endif

#if VLB_WEBRTC
#import <LiveKitWebRTC/RTCCVPixelBuffer.h>
#import <LiveKitWebRTC/RTCVideoFrame.h>
#endif

// ---------- settings + stats shared with JS ----------
@interface VLBVisionStore : NSObject
@end
@implementation VLBVisionStore
static NSDictionary *gSettings;
static NSDictionary *gStats;
+ (void)setJSON:(NSString *)json {
  NSData *d = [json dataUsingEncoding:NSUTF8StringEncoding];
  id o = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
  if ([o isKindOfClass:[NSDictionary class]]) { @synchronized(self) { gSettings = o; } }
}
+ (NSDictionary *)current { @synchronized(self) { return gSettings; } }
+ (void)setStats:(NSDictionary *)s { @synchronized(self) { gStats = s; } }
+ (NSString *)statsJSON {
  NSDictionary *s; @synchronized(self) { s = gStats ?: @{}; }
  NSData *d = [NSJSONSerialization dataWithJSONObject:s options:0 error:nil];
  return d ? [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] : @"{}";
}
@end

static double num(NSDictionary *s, NSString *k, double def) { id v = s[k]; return [v isKindOfClass:[NSNumber class]] ? [v doubleValue] : def; }
static NSString *str(NSDictionary *s, NSString *k, NSString *def) { id v = s[k]; return [v isKindOfClass:[NSString class]] ? v : def; }
static CIColor *hexColor(NSString *h, CGFloat a) {
  unsigned int n = 0; [[NSScanner scannerWithString:[h stringByReplacingOccurrencesOfString:@"#" withString:@""]] scanHexInt:&n];
  return [CIColor colorWithRed:((n >> 16) & 255) / 255.0 green:((n >> 8) & 255) / 255.0 blue:(n & 255) / 255.0 alpha:a];
}
typedef struct { float sh[3]; float hi[3]; float con, sat, warm, fade; } VLBGrade;
static VLBGrade gradeFor(NSString *idv) {
  NSDictionary *G = @{
    @"obsidian": @[@-0.02, @-0.01, @0.02, @0.07, @0.04, @-0.04, @1.18, @0.85, @0.2, @0.02],
    @"blockbuster": @[@-0.04, @0.03, @0.07, @0.08, @0.03, @-0.05, @1.15, @1.05, @0.1, @0],
    @"film": @[@0.02, @0.01, @0.03, @0.05, @0.03, @-0.02, @0.95, @0.9, @0.25, @0.07],
    @"noir": @[@0, @0, @0, @0, @0, @0, @1.3, @0, @0, @0.03],
    @"crystal": @[@0, @0.01, @0.04, @-0.01, @0.01, @0.03, @1.05, @1.05, @-0.2, @0],
    @"velvet": @[@0.03, @-0.01, @0.02, @0.06, @0.01, @0.02, @1.02, @0.95, @0.1, @0.04],
    @"neon": @[@0.03, @-0.02, @0.09, @-0.03, @0.06, @0.07, @1.2, @1.25, @-0.15, @0],
    @"moon": @[@-0.02, @0, @0.06, @-0.02, @0.01, @0.05, @1.08, @0.7, @-0.35, @0.03],
    @"golden": @[@0.03, @0, @-0.03, @0.09, @0.05, @-0.04, @1.05, @1.1, @0.45, @0.02],
    @"holo": @[@0.04, @-0.02, @0.07, @-0.02, @0.05, @0.06, @1.1, @1.3, @0, @0.02],
  };
  NSArray *a = G[idv]; VLBGrade g = {{0, 0, 0}, {0, 0, 0}, 1, 1, 0, 0};
  if (a.count == 10) { for (int i = 0; i < 3; i++) { g.sh[i] = [a[i] floatValue]; g.hi[i] = [a[i + 3] floatValue]; } g.con = [a[6] floatValue]; g.sat = [a[7] floatValue]; g.warm = [a[8] floatValue]; g.fade = [a[9] floatValue]; }
  return g;
}
static float sstep(float a, float b, float x) { float t = fminf(fmaxf((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }

#if VLB_WEBRTC
@interface VLBVisionProcessor : NSObject <VideoFrameProcessorDelegate>
@end

@implementation VLBVisionProcessor {
  CIContext *_ctx; CVPixelBufferPoolRef _pool; size_t _pw, _ph;
  dispatch_queue_t _q; BOOL _busy; NSUInteger _n; int _fails; int _level; double _avgMs; double _t0;
  CIImage *_mask; CGSize _maskSize; BOOL _hasFace; CGPoint _faceC; CGFloat _faceR; CGPoint _eyeL, _eyeR, _mouth, _cheekL, _cheekR; CGFloat _mouthW, _mouthH;
  NSData *_cube; NSString *_cubeKey; CIImage *_skinCubeSrc; NSData *_skinCube;
  CGColorSpaceRef _srgb; NSString *_bgUrl; CIImage *_bgImg; CIColor *_bgAvg; float _autoEV; float _luma; NSUInteger _frames; double _fpsT; int _fps;
}
static VLBVisionProcessor *gProc;
+ (void)registerVision {
  if (gProc) return;
  gProc = [VLBVisionProcessor new];
  [ProcessorProvider addProcessor:gProc forName:@"vlbe_vision"];
}
+ (NSNumber *)isRegistered { return @(gProc != nil); }

- (instancetype)init {
  if ((self = [super init])) {
    id<MTLDevice> dev = MTLCreateSystemDefaultDevice();
    NSDictionary *o = @{ kCIContextCacheIntermediates: @NO, kCIContextWorkingColorSpace: (__bridge_transfer id)CGColorSpaceCreateWithName(kCGColorSpaceSRGB) };
    _ctx = dev ? [CIContext contextWithMTLDevice:dev options:o] : [CIContext contextWithOptions:o];
    _q = dispatch_queue_create("vlbe.vision.ai", DISPATCH_QUEUE_SERIAL);
    _level = 2; _avgMs = 10; _t0 = CACurrentMediaTime(); _fpsT = _t0; _luma = 0.5;
    _skinCube = [self buildSkinCube];
    _srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  }
  return self;
}

// chroma-only skin likelihood (same model as the web/Android shader): works on every complexion
- (NSData *)buildSkinCube {
  const int N = 32; NSMutableData *d = [NSMutableData dataWithLength:N * N * N * 4 * sizeof(float)]; float *p = d.mutableBytes;
  for (int b = 0; b < N; b++) for (int g = 0; g < N; g++) for (int r = 0; r < N; r++) {
    float R = r / (float)(N - 1), G = g / (float)(N - 1), B = b / (float)(N - 1);
    float cb = 0.5 - 0.168736 * R - 0.331264 * G + 0.5 * B, cr = 0.5 + 0.5 * R - 0.418688 * G - 0.081312 * B;
    float dx = (cb - 0.42) / 0.09, dy = (cr - 0.6) / 0.075; float dist = sqrtf(dx * dx + dy * dy);
    float l = 0.299 * R + 0.587 * G + 0.114 * B;
    float w = (1 - sstep(0.7, 1.25, dist)) * sstep(0.06, 0.16, l);
    float *o = p + ((b * N + g) * N + r) * 4; o[0] = o[1] = o[2] = w; o[3] = 1;
  }
  return d;
}
// cinematic grade baked into a real 3D LUT (CIColorCube), rebuilt only when the grade or strength changes
- (NSData *)cubeFor:(NSString *)gid amount:(float)amt {
  NSString *key = [NSString stringWithFormat:@"%@:%.2f", gid, amt];
  if ([key isEqualToString:_cubeKey]) return _cube;
  VLBGrade g = gradeFor(gid); const int N = 25;
  NSMutableData *d = [NSMutableData dataWithLength:N * N * N * 4 * sizeof(float)]; float *p = d.mutableBytes;
  for (int b = 0; b < N; b++) for (int gg = 0; gg < N; gg++) for (int r = 0; r < N; r++) {
    float c[3] = { r / (float)(N - 1), gg / (float)(N - 1), b / (float)(N - 1) }; float o[3];
    float l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; float t = sstep(0.1, 0.9, l);
    for (int i = 0; i < 3; i++) o[i] = c[i] + g.sh[i] * (1 - t) + g.hi[i] * t;
    o[0] += g.warm * 0.06; o[2] -= g.warm * 0.06;
    for (int i = 0; i < 3; i++) o[i] = (o[i] - 0.5) * g.con + 0.5;
    float l2 = 0.299 * o[0] + 0.587 * o[1] + 0.114 * o[2];
    for (int i = 0; i < 3; i++) { o[i] = l2 + (o[i] - l2) * g.sat; o[i] = o[i] * (1 - g.fade) + g.fade * 0.12; o[i] = c[i] + (o[i] - c[i]) * amt; }
    float *q = p + ((b * N + gg) * N + r) * 4; for (int i = 0; i < 3; i++) q[i] = fminf(fmaxf(o[i], 0), 1); q[3] = 1;
  }
  _cube = d; _cubeKey = key; return d;
}

- (CVPixelBufferRef)outBuffer:(size_t)w h:(size_t)h CF_RETURNS_RETAINED {
  if (!_pool || _pw != w || _ph != h) {
    if (_pool) CVPixelBufferPoolRelease(_pool);
    NSDictionary *attrs = @{ (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA), (id)kCVPixelBufferWidthKey: @(w), (id)kCVPixelBufferHeightKey: @(h),
                             (id)kCVPixelBufferIOSurfacePropertiesKey: @{}, (id)kCVPixelBufferMetalCompatibilityKey: @YES };
    CVPixelBufferPoolCreate(kCFAllocatorDefault, NULL, (__bridge CFDictionaryRef)attrs, &_pool); _pw = w; _ph = h;
  }
  CVPixelBufferRef out = NULL;
  if (_pool) CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, _pool, &out);
  return out;
}

static BOOL needsPerson(NSDictionary *s) { return ![str(s, @"bg", @"none") isEqualToString:@"none"] || ![str(s, @"fx", @"none") isEqualToString:@"none"] || num(s, @"depth", 0) > 0 || ![str(s, @"light", @"none") isEqualToString:@"none"]; }
static BOOL needsFace(NSDictionary *s) { return num(s, @"eyes", 0) > 0 || num(s, @"teeth", 0) > 0 || num(s, @"lips", 0) > 0 || num(s, @"blush", 0) > 0 || ![str(s, @"light", @"none") isEqualToString:@"none"]; }

// Vision AI on a background queue with a small copy of the frame; results are used by the next frames.
- (void)analyze:(CIImage *)img settings:(NSDictionary *)s {
  if (_busy || _level == 0) return;
  BOOL person = needsPerson(s), face = needsFace(s);
  if (!person && !face) { @synchronized(self) { _mask = nil; _hasFace = NO; } return; }
  _busy = YES;
  CGFloat sc = 384.0 / MAX(img.extent.size.width, 1);
  CIImage *small = [img imageByApplyingTransform:CGAffineTransformMakeScale(sc, sc)];
  CGSize full = img.extent.size; int level = _level;
  dispatch_async(_q, ^{
    @autoreleasepool {
      VNImageRequestHandler *h = [[VNImageRequestHandler alloc] initWithCIImage:small options:@{}];
      NSMutableArray *reqs = [NSMutableArray array];
      VNGeneratePersonSegmentationRequest *seg = nil; VNDetectFaceLandmarksRequest *fr = nil;
      if (person) {
        seg = [VNGeneratePersonSegmentationRequest new];
        seg.qualityLevel = level == 2 ? VNGeneratePersonSegmentationRequestQualityLevelBalanced : VNGeneratePersonSegmentationRequestQualityLevelFast;
        seg.outputPixelFormat = kCVPixelFormatType_OneComponent8;
        [reqs addObject:seg];
      }
      if (face) { fr = [VNDetectFaceLandmarksRequest new]; [reqs addObject:fr]; }
      if ([h performRequests:reqs error:nil]) {
        if (seg) {
          VNPixelBufferObservation *o = seg.results.firstObject;
          if (o) {
            CIImage *m = [CIImage imageWithCVPixelBuffer:o.pixelBuffer];
            CGFloat sx = full.width / m.extent.size.width, sy = full.height / m.extent.size.height;
            m = [[m imageByApplyingTransform:CGAffineTransformMakeScale(sx, sy)] imageByApplyingGaussianBlurWithSigma:1.2]; // soft hair edges
            @synchronized(self) { self->_mask = [m imageByCroppingToRect:CGRectMake(0, 0, full.width, full.height)]; }
          }
        } else { @synchronized(self) { self->_mask = nil; } }
        VNFaceObservation *f = fr.results.firstObject;
        @synchronized(self) {
          if (f) {
            CGRect bb = f.boundingBox; CGFloat W = full.width, H = full.height;
            CGPoint (^pt)(VNFaceLandmarkRegion2D *) = ^CGPoint(VNFaceLandmarkRegion2D *r) {
              if (!r || r.pointCount == 0) return CGPointMake(NAN, NAN);
              CGFloat x = 0, y = 0; for (NSUInteger i = 0; i < r.pointCount; i++) { x += r.normalizedPoints[i].x; y += r.normalizedPoints[i].y; }
              x /= r.pointCount; y /= r.pointCount;
              return CGPointMake((bb.origin.x + x * bb.size.width) * W, (bb.origin.y + y * bb.size.height) * H);
            };
            self->_faceC = CGPointMake(CGRectGetMidX(bb) * W, CGRectGetMidY(bb) * H); self->_faceR = bb.size.width * W * 0.6;
            self->_eyeL = pt(f.landmarks.leftEye); self->_eyeR = pt(f.landmarks.rightEye);
            VNFaceLandmarkRegion2D *inner = f.landmarks.innerLips;
            self->_mouth = pt(inner);
            CGFloat minX = 1, maxX = 0, minY = 1, maxY = 0;
            for (NSUInteger i = 0; i < inner.pointCount; i++) { CGPoint q = inner.normalizedPoints[i]; minX = MIN(minX, q.x); maxX = MAX(maxX, q.x); minY = MIN(minY, q.y); maxY = MAX(maxY, q.y); }
            self->_mouthW = (maxX - minX) * bb.size.width * W; self->_mouthH = (maxY - minY) * bb.size.height * H;
            self->_cheekL = CGPointMake(self->_faceC.x - bb.size.width * W * 0.27, self->_faceC.y - bb.size.height * H * 0.08);
            self->_cheekR = CGPointMake(self->_faceC.x + bb.size.width * W * 0.27, self->_faceC.y - bb.size.height * H * 0.08);
            self->_hasFace = !isnan(self->_mouth.x);
          } else self->_hasFace = NO;
          self->_busy = NO;
        }
      } else { @synchronized(self) { self->_busy = NO; } }
    }
  });
}

- (CIImage *)radial:(CGPoint)c r0:(CGFloat)r0 r1:(CGFloat)r1 color:(CIColor *)col extent:(CGRect)e {
  CIFilter *f = [CIFilter filterWithName:@"CIRadialGradient"];
  [f setValue:[CIVector vectorWithX:c.x Y:c.y] forKey:@"inputCenter"]; [f setValue:@(r0) forKey:@"inputRadius0"]; [f setValue:@(r1) forKey:@"inputRadius1"];
  [f setValue:col forKey:@"inputColor0"]; [f setValue:[CIColor colorWithRed:0 green:0 blue:0 alpha:0] forKey:@"inputColor1"];
  return [f.outputImage imageByCroppingToRect:e];
}
- (CIImage *)blend:(CIImage *)top over:(CIImage *)bottom mask:(CIImage *)m {
  return [top imageByApplyingFilter:@"CIBlendWithMask" withInputParameters:@{ kCIInputBackgroundImageKey: bottom, kCIInputMaskImageKey: m }];
}
- (CIImage *)scaled:(CIImage *)m by:(float)a {
  return [m imageByApplyingFilter:@"CIColorMatrix" withInputParameters:@{ @"inputRVector": [CIVector vectorWithX:a Y:0 Z:0 W:0], @"inputGVector": [CIVector vectorWithX:0 Y:a Z:0 W:0], @"inputBVector": [CIVector vectorWithX:0 Y:0 Z:a W:0] }];
}

- (CIImage *)render:(CIImage *)img s:(NSDictionary *)s t:(double)t {
  CGRect e = img.extent; CIImage *src = img; CIImage *c = img;
  // ---- beauty: edge-aware smoothing on skin only, fine texture added back
  float sAmt = fminf(num(s, @"smooth", 0) / 100 * 0.85 + num(s, @"blemish", 0) / 100 * 0.6, 1);
  if (sAmt > 0.01) {
    CIImage *skin = [src imageByApplyingFilter:@"CIColorCube" withInputParameters:@{ @"inputCubeDimension": @32, @"inputCubeData": _skinCube }];
    CIImage *base = num(s, @"blemish", 0) > 0 ? [src imageByApplyingFilter:@"CIMedianFilter"] : src;
    CIImage *soft = [[[base imageByClampingToExtent] imageByApplyingGaussianBlurWithSigma:1.5 + 4 * sAmt] imageByCroppingToRect:e];
    c = [self blend:soft over:src mask:[self scaled:skin by:sAmt]];
    c = [c imageByApplyingFilter:@"CISharpenLuminance" withInputParameters:@{ @"inputSharpness": @(0.35 * sAmt), @"inputRadius": @1.2 }];
  }
  float dn = num(s, @"denoise", 0) / 100, sh = num(s, @"sharpen", 0) / 100;
  if (dn > 0.01 || sh > 0.01) c = [c imageByApplyingFilter:@"CINoiseReduction" withInputParameters:@{ @"inputNoiseLevel": @(0.03 * dn), @"inputSharpness": @(0.4 + sh * 1.6) }];
  // ---- face enhancement & makeup (Vision landmarks)
  if (_hasFace) {
    float eyes = num(s, @"eyes", 0) / 100, teeth = num(s, @"teeth", 0) / 100, lips = num(s, @"lips", 0) / 100, blush = num(s, @"blush", 0) / 100;
    if (eyes > 0.01 && !isnan(_eyeL.x)) {
      CIImage *bright = [c imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputBrightness": @0.05, @"inputContrast": @1.12, @"inputSaturation": @1.05 }];
      CIImage *m = [[self radial:_eyeL r0:_faceR * 0.06 r1:_faceR * 0.2 color:[CIColor colorWithRed:eyes green:eyes blue:eyes] extent:e] imageByCompositingOverImage:[self radial:_eyeR r0:_faceR * 0.06 r1:_faceR * 0.2 color:[CIColor colorWithRed:eyes green:eyes blue:eyes] extent:e]];
      c = [self blend:bright over:c mask:m];
    }
    BOOL open = _mouthH > _mouthW * 0.18;
    if (teeth > 0.01 && open) {
      CIImage *white = [c imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputBrightness": @0.06, @"inputSaturation": @0.35, @"inputContrast": @1.0 }];
      c = [self blend:white over:c mask:[self radial:_mouth r0:_mouthW * 0.1 r1:_mouthW * 0.5 color:[CIColor colorWithRed:teeth green:teeth blue:teeth] extent:e]];
    }
    if (lips > 0.01) {
      CIImage *tint = [[CIImage imageWithColor:hexColor(str(s, @"lipColor", @"#B4234A"), 1)] imageByCroppingToRect:e];
      CIImage *lipped = [tint imageByApplyingFilter:@"CISoftLightBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
      CIImage *m = [self radial:_mouth r0:_mouthW * (open ? 0.45 : 0.15) r1:_mouthW * 0.75 color:[CIColor colorWithRed:lips * 0.8 green:lips * 0.8 blue:lips * 0.8] extent:e];
      c = [self blend:lipped over:c mask:m];
    }
    if (blush > 0.01) {
      CIColor *pink = [CIColor colorWithRed:0.95 green:0.45 blue:0.5 alpha:blush * 0.35];
      CIImage *g = [[self radial:_cheekL r0:0 r1:_faceR * 0.35 color:pink extent:e] imageByCompositingOverImage:[self radial:_cheekR r0:0 r1:_faceR * 0.35 color:pink extent:e]];
      c = [g imageByApplyingFilter:@"CISoftLightBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
    }
  }
  // ---- exposure, low light, HDR, white balance
  float ev = num(s, @"exposure", 0) / 100 * 1.2 + _autoEV;
  if (fabsf(ev) > 0.01) c = [c imageByApplyingFilter:@"CIExposureAdjust" withInputParameters:@{ @"inputEV": @(ev) }];
  float hdr = num(s, @"hdr", 0) / 100;
  if (hdr > 0.01) c = [c imageByApplyingFilter:@"CIHighlightShadowAdjust" withInputParameters:@{ @"inputShadowAmount": @(hdr * 0.9), @"inputHighlightAmount": @(1 - hdr * 0.45) }];
  float warm = num(s, @"warmth", 0) / 100;
  if (fabsf(warm) > 0.01) c = [c imageByApplyingFilter:@"CITemperatureAndTint" withInputParameters:@{ @"inputNeutral": [CIVector vectorWithX:6500 Y:0], @"inputTargetNeutral": [CIVector vectorWithX:6500 - warm * 2200 Y:0] }];
  // ---- cinematic 3D LUT
  NSString *gid = str(s, @"grade", @"none"); float gAmt = num(s, @"gradeAmt", 70) / 100;
  if (![gid isEqualToString:@"none"] && gAmt > 0.01) c = [c imageByApplyingFilter:@"CIColorCube" withInputParameters:@{ @"inputCubeDimension": @25, @"inputCubeData": [self cubeFor:gid amount:gAmt] }];
  float con = num(s, @"contrast", 0) / 100, sat = num(s, @"saturation", 0) / 100;
  if (fabsf(con) > 0.01 || fabsf(sat) > 0.01) c = [c imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputContrast": @(1 + con * 0.5), @"inputSaturation": @(1 + sat), @"inputBrightness": @0 }];
  // ---- virtual lighting that follows your face
  NSString *light = str(s, @"light", @"none");
  if (![light isEqualToString:@"none"]) {
    float amt = num(s, @"lightAmt", 60) / 100, shadows = num(s, @"shadows", 30) / 100, ang = num(s, @"lightAngle", 315) * M_PI / 180;
    CGPoint fc = _hasFace ? _faceC : CGPointMake(e.size.width / 2, e.size.height * 0.6); CGFloat fr = _hasFace ? _faceR : e.size.height * 0.3;
    CGPoint lp = CGPointMake(fc.x + cos(ang) * fr * 1.6, fc.y + sin(ang) * fr * 1.6), dp = CGPointMake(fc.x - cos(ang) * fr * 1.6, fc.y - sin(ang) * fr * 1.6);
    CIColor *c1 = hexColor(str(s, @"lightColor", @"#FFE8C2"), amt * 0.55), *c2 = hexColor(str(s, @"lightColor2", @"#3AA0FF"), amt * 0.5);
    CIImage *lit;
    if ([light isEqualToString:@"ring"]) lit = [[self radial:fc r0:fr * 0.3 r1:fr * 2.4 color:c1 extent:e] imageByApplyingFilter:@"CIScreenBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
    else if ([light isEqualToString:@"rgb"]) {
      CIImage *g = [[self radial:lp r0:0 r1:fr * 2.6 color:c1 extent:e] imageByCompositingOverImage:[self radial:dp r0:0 r1:fr * 2.6 color:c2 extent:e]];
      lit = [g imageByApplyingFilter:@"CISoftLightBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
    } else {
      CIImage *key = [[self radial:lp r0:fr * 0.2 r1:fr * 2.8 color:c1 extent:e] imageByApplyingFilter:@"CIScreenBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
      if ([light isEqualToString:@"cinematic"]) key = [[self radial:dp r0:fr * 0.9 r1:fr * 2.2 color:c2 extent:e] imageByApplyingFilter:@"CIScreenBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: key }];
      CIImage *shade = [self radial:dp r0:0 r1:fr * 1.8 color:[CIColor colorWithRed:0 green:0 blue:0 alpha:shadows * amt * 0.45] extent:e];
      lit = [shade imageByCompositingOverImage:key];
    }
    c = _mask ? [self blend:lit over:c mask:_mask] : lit;
  }
  // ---- background studio (no green screen needed)
  NSString *bg = str(s, @"bg", @"none"); float depth = num(s, @"depth", 0) / 100;
  if (_mask && (![bg isEqualToString:@"none"] || depth > 0.01)) {
    CIImage *back;
    float amt = num(s, @"bgAmt", 70) / 100;
    if ([bg isEqualToString:@"none"] || [bg isEqualToString:@"blur"]) { // blur a quarter-size copy: fast, creamy bokeh
      float r = [bg isEqualToString:@"blur"] ? 3 + 14 * amt : 2 + 10 * depth;
      back = [[[[[src imageByApplyingTransform:CGAffineTransformMakeScale(0.25, 0.25)] imageByClampingToExtent] imageByApplyingGaussianBlurWithSigma:r] imageByApplyingTransform:CGAffineTransformMakeScale(4, 4)] imageByCroppingToRect:e];
    } else if ([bg isEqualToString:@"color"]) back = [[CIImage imageWithColor:hexColor(str(s, @"bgColor", @"#0B0B0F"), 1)] imageByCroppingToRect:e];
    else {
      NSString *url = str(s, @"bgUrl", @"");
      if ([url hasPrefix:@"anim:"]) back = [self animated:url t:t extent:e];
      else { [self loadBg:url]; back = _bgImg ? [self fill:_bgImg extent:e] : [[CIImage imageWithColor:hexColor(str(s, @"bgColor", @"#0B0B0F"), 1)] imageByCroppingToRect:e]; }
      float match = num(s, @"bgMatch", 40) / 100;
      if (match > 0.01 && _bgAvg) {
        CIImage *tint = [[CIImage imageWithColor:[CIColor colorWithRed:_bgAvg.red green:_bgAvg.green blue:_bgAvg.blue alpha:match * 0.35]] imageByCroppingToRect:e];
        c = [tint imageByApplyingFilter:@"CISoftLightBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: c }];
      }
    }
    c = [self blend:c over:back mask:_mask];
  }
  // ---- 3D effects wrapped around your silhouette
  NSString *fx = str(s, @"fx", @"none");
  if (_mask && ![fx isEqualToString:@"none"] && _level > 0) {
    float amt = num(s, @"fxAmt", 60) / 100; CIColor *fc = hexColor(str(s, @"fxColor", @"#F5C451"), 1);
    CIImage *edge = [[_mask imageByApplyingFilter:@"CIMorphologyGradient" withInputParameters:@{ @"inputRadius": @(e.size.height / 60) }] imageByApplyingGaussianBlurWithSigma:e.size.height / 90];
    float pulse = 0.75 + 0.25 * sin(t * 3);
    if ([fx isEqualToString:@"lightning"]) pulse = (fmod(t * 7.3, 1.0) > 0.82 ? 2.2 : 0.5);
    CIImage *noise = [[[CIFilter filterWithName:@"CIRandomGenerator"].outputImage imageByApplyingTransform:CGAffineTransformMakeScale(e.size.width / 180, [fx isEqualToString:@"fire"] ? e.size.height / 40 : e.size.height / 180)] imageByApplyingTransform:CGAffineTransformMakeTranslation(0, fmod(t * 140, 4000))];
    noise = [[noise imageByApplyingGaussianBlurWithSigma:[fx isEqualToString:@"sparkle"] ? 0.5 : 6] imageByCroppingToRect:e];
    if ([fx isEqualToString:@"sparkle"]) noise = [noise imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputContrast": @8, @"inputBrightness": @-0.55, @"inputSaturation": @0 }];
    CIImage *shape = [edge imageByApplyingFilter:@"CIMultiplyCompositing" withInputParameters:@{ kCIInputBackgroundImageKey: [fx isEqualToString:@"aura"] ? edge : noise }];
    float k = amt * pulse * 1.6;
    CIImage *glow = [shape imageByApplyingFilter:@"CIColorMatrix" withInputParameters:@{ @"inputRVector": [CIVector vectorWithX:fc.red * k Y:0 Z:0 W:0], @"inputGVector": [CIVector vectorWithX:0 Y:fc.green * k Z:0 W:0], @"inputBVector": [CIVector vectorWithX:0 Y:0 Z:fc.blue * k W:0], @"inputAVector": [CIVector vectorWithX:0 Y:0 Z:0 W:1] }];
    c = [[glow imageByApplyingFilter:@"CIAdditionCompositing" withInputParameters:@{ kCIInputBackgroundImageKey: c }] imageByCroppingToRect:e];
  }
  float vig = num(s, @"vignette", 0) / 100;
  if (vig > 0.01) c = [c imageByApplyingFilter:@"CIVignette" withInputParameters:@{ @"inputIntensity": @(vig * 1.4), @"inputRadius": @(1.6) }];
  return [c imageByCroppingToRect:e];
}

- (CIImage *)fill:(CIImage *)img extent:(CGRect)e {
  CGFloat s = MAX(e.size.width / img.extent.size.width, e.size.height / img.extent.size.height);
  CIImage *m = [img imageByApplyingTransform:CGAffineTransformMakeScale(s, s)];
  m = [m imageByApplyingTransform:CGAffineTransformMakeTranslation((e.size.width - m.extent.size.width) / 2 - m.extent.origin.x, (e.size.height - m.extent.size.height) / 2 - m.extent.origin.y)];
  return [m imageByCroppingToRect:e];
}
- (CIImage *)animated:(NSString *)kind t:(double)t extent:(CGRect)e {
  CIColor *a, *b; CGFloat sweep = sin(t * 0.4) * e.size.width * 0.5;
  if ([kind hasSuffix:@"galaxy"]) { a = [CIColor colorWithRed:0.03 green:0.02 blue:0.12]; b = [CIColor colorWithRed:0.45 green:0.12 blue:0.55]; }
  else if ([kind hasSuffix:@"gold"]) { a = [CIColor colorWithRed:0.2 green:0.1 blue:0.02]; b = [CIColor colorWithRed:1 green:0.82 blue:0.42]; }
  else if ([kind hasSuffix:@"club"]) { a = [CIColor colorWithRed:0.86 green:0.15 blue:0.47]; b = [CIColor colorWithRed:0.15 green:0.39 blue:0.92]; }
  else { a = [CIColor colorWithRed:0.05 green:0.6 blue:0.45]; b = [CIColor colorWithRed:0.45 green:0.25 blue:0.9]; }
  CIFilter *g = [CIFilter filterWithName:@"CILinearGradient"];
  [g setValue:[CIVector vectorWithX:e.size.width / 2 + sweep Y:0] forKey:@"inputPoint0"]; [g setValue:[CIVector vectorWithX:e.size.width / 2 - sweep Y:e.size.height] forKey:@"inputPoint1"];
  [g setValue:a forKey:@"inputColor0"]; [g setValue:b forKey:@"inputColor1"];
  CIImage *out = [g.outputImage imageByCroppingToRect:e];
  CIImage *noise = [[[[CIFilter filterWithName:@"CIRandomGenerator"].outputImage imageByApplyingTransform:CGAffineTransformMakeScale(e.size.width / 60, e.size.height / 60)] imageByApplyingTransform:CGAffineTransformMakeTranslation(t * 20, t * 8)] imageByApplyingGaussianBlurWithSigma:18];
  noise = [[noise imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputSaturation": @0, @"inputContrast": @1.6, @"inputBrightness": @-0.25 }] imageByCroppingToRect:e];
  if ([kind hasSuffix:@"galaxy"]) noise = [[[CIFilter filterWithName:@"CIRandomGenerator"].outputImage imageByApplyingFilter:@"CIColorControls" withInputParameters:@{ @"inputSaturation": @0, @"inputContrast": @12, @"inputBrightness": @-0.92 }] imageByCroppingToRect:e];
  return [[noise imageByApplyingFilter:@"CIScreenBlendMode" withInputParameters:@{ kCIInputBackgroundImageKey: out }] imageByCroppingToRect:e];
}
- (void)loadBg:(NSString *)url {
  if ([url isEqualToString:_bgUrl]) return;
  _bgUrl = url; _bgImg = nil; _bgAvg = nil;
  NSURL *u = [NSURL URLWithString:url]; if (!u) return;
  [[[NSURLSession sharedSession] dataTaskWithURL:u completionHandler:^(NSData *d, NSURLResponse *r, NSError *err) {
    CIImage *img = d ? [CIImage imageWithData:d options:@{ kCIImageApplyOrientationProperty: @YES }] : nil;
    if (!img) return;
    img = [img imageByApplyingTransform:CGAffineTransformMakeTranslation(-img.extent.origin.x, -img.extent.origin.y)];
    CIImage *avg = [img imageByApplyingFilter:@"CIAreaAverage" withInputParameters:@{ kCIInputExtentKey: [CIVector vectorWithCGRect:img.extent] }];
    uint8_t px[4] = {0}; [self->_ctx render:avg toBitmap:px rowBytes:4 bounds:CGRectMake(0, 0, 1, 1) format:kCIFormatRGBA8 colorSpace:nil];
    @synchronized(self) { if ([url isEqualToString:self->_bgUrl]) { self->_bgImg = img; self->_bgAvg = [CIColor colorWithRed:px[0] / 255.0 green:px[1] / 255.0 blue:px[2] / 255.0]; } }
  }] resume];
}

- (LKRTCVideoFrame *)capturer:(LKRTCVideoCapturer *)capturer didCaptureVideoFrame:(LKRTCVideoFrame *)frame {
  NSDictionary *s = [VLBVisionStore current];
  if (!s || ![s[@"on"] boolValue] || _fails > 5) return frame;
  if (![frame.buffer isKindOfClass:[LKRTCCVPixelBuffer class]]) return frame;
  @try {
    double t0 = CACurrentMediaTime();
    CVPixelBufferRef pb = ((LKRTCCVPixelBuffer *)frame.buffer).pixelBuffer;
    CIImage *img = [CIImage imageWithCVPixelBuffer:pb];
    // work upright so face, light direction and backgrounds are the right way up; the frame is sent with rotation 0
    int rot = (int)frame.rotation;
    if (rot == 90) img = [img imageByApplyingCGOrientation:kCGImagePropertyOrientationRight];
    else if (rot == 180) img = [img imageByApplyingCGOrientation:kCGImagePropertyOrientationDown];
    else if (rot == 270) img = [img imageByApplyingCGOrientation:kCGImagePropertyOrientationLeft];
    img = [img imageByApplyingTransform:CGAffineTransformMakeTranslation(-img.extent.origin.x, -img.extent.origin.y)];
    _n++;
    NSProcessInfoThermalState th = [NSProcessInfo processInfo].thermalState;
    if (th >= NSProcessInfoThermalStateSerious && _level > 0) _level = th == NSProcessInfoThermalStateCritical ? 0 : 1;
    int cap = (int)num(s, @"maxLevel", 2); if (_level > cap) _level = cap; // Performance Lab mode
    if (_n % (_level == 2 ? 2 : 4) == 0) [self analyze:img settings:s];
    if (_n % 15 == 0) { // scene brightness for low-light correction
      CIImage *avg = [img imageByApplyingFilter:@"CIAreaAverage" withInputParameters:@{ kCIInputExtentKey: [CIVector vectorWithCGRect:img.extent] }];
      uint8_t px[4] = {0}; [_ctx render:avg toBitmap:px rowBytes:4 bounds:CGRectMake(0, 0, 1, 1) format:kCIFormatRGBA8 colorSpace:nil];
      _luma = (0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2]) / 255.0;
    }
    float target = [s[@"autoLow"] boolValue] ? fminf(fmaxf((0.42 - _luma) * 2.6, 0), 1.2) : 0;
    _autoEV += (target - _autoEV) * 0.08;
    CIImage *out; @synchronized(self) { out = [self render:img s:s t:t0 - _t0]; }
    size_t w = (size_t)img.extent.size.width, h = (size_t)img.extent.size.height;
    CVPixelBufferRef ob = [self outBuffer:w h:h];
    if (!ob) return frame;
    [_ctx render:out toCVPixelBuffer:ob bounds:CGRectMake(0, 0, w, h) colorSpace:_srgb];
    LKRTCCVPixelBuffer *rb = [[LKRTCCVPixelBuffer alloc] initWithPixelBuffer:ob];
    CVPixelBufferRelease(ob);
    LKRTCVideoFrame *res = [[LKRTCVideoFrame alloc] initWithBuffer:rb rotation:0 timeStampNs:frame.timeStampNs];
    double ms = (CACurrentMediaTime() - t0) * 1000;
    _avgMs = _avgMs * 0.92 + ms * 0.08; _frames++;
    // adaptive quality: slow frames drop the AI level, headroom brings it back (never below what heat allows)
    if (_avgMs > 26 && _level > 0 && _n % 30 == 0) _level--;
    else if (_avgMs < 12 && _level < 2 && th < NSProcessInfoThermalStateSerious && _n % 150 == 0) _level++;
    if (t0 - _fpsT > 1) {
      _fps = (int)round(_frames / (t0 - _fpsT)); _frames = 0; _fpsT = t0;
      NSArray *names = @[@"nominal", @"fair", @"serious", @"critical"];
      [VLBVisionStore setStats:@{ @"engine": @"ios-coreimage", @"fps": @(_fps), @"ms": @(round(_avgMs * 10) / 10), @"level": @(_level), @"luma": @(_luma), @"warmth": @0, @"thermal": names[MIN((NSUInteger)th, 3)] }];
    }
    _fails = 0;
    return res;
  } @catch (NSException *ex) {
    _fails++; // repeated failures: stay on the original camera feed
    return frame;
  }
}
@end
#else
// livekit-react-native-webrtc headers not found: the module loads but leaves the camera untouched.
@interface VLBVisionProcessor : NSObject
@end
@implementation VLBVisionProcessor
+ (void)registerVision {}
+ (NSNumber *)isRegistered { return @NO; }
@end
#endif
