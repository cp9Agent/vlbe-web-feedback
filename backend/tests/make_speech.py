# Helper: generate a short speech mp3 (used by iter17 STT test)
import asyncio
import os

from dotenv import load_dotenv
from emergentintegrations.llm.openai import OpenAITextToSpeech

load_dotenv("/app/backend/.env")


async def main():
    tts = OpenAITextToSpeech(api_key=os.environ["EMERGENT_LLM_KEY"])
    audio = await tts.generate_speech(text="Hello everyone, welcome to my live stream tonight.", model="tts-1", voice="alloy")
    open("/tmp/speech.mp3", "wb").write(audio)
    print("bytes", len(audio))

asyncio.run(main())
