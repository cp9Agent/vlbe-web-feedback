// One QueryClient for the whole app; the provider in app/_layout.tsx uses
// this instance. Import it for cache calls outside components, for example
// queryClient.invalidateQueries or setQueryData in websocket or push
// handlers; inside components useQueryClient() returns this same instance.
import { QueryClient } from "@tanstack/react-query";

// Bounded client cache: inactive queries are released sooner, and clear failures (4xx) are not
// retried, which prevents duplicate API requests and lowers retained memory on phones.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 2 * 60 * 1000,
      retry: (failureCount, error: any) => {
        const status = Number(error?.status);
        if (status >= 400 && status < 500) return false;
        return failureCount < 1;
      },
    },
  },
});
