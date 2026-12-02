// TASK-1159 — app root: react-query provider + the hash router.

import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createHashRouter } from "react-router-dom";
import { queryClient } from "./query-client";
import { routes } from "./router";

const router = createHashRouter(routes);

export function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
