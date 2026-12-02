// TASK-1570 — fetches one conversation on demand for the detail pane. TASK-3593
// dropped the list (the Conversations screen); DetailPanel reads one thread.

import { useQuery } from "@tanstack/react-query";
import { fetchConversation, type ConversationDetail } from "../api/conversations";
import { HEALTH_POLL_MS } from "./use-health";

export interface ConversationDetailView {
  detail: ConversationDetail | undefined;
  isLoading: boolean;
  isError: boolean;
  /** TASK-2550 — re-read the thread after a decide or signoff. */
  refetch: () => void;
}

export function useConversation(id: string | null): ConversationDetailView {
  const q = useQuery({
    queryKey: ["conversations", "detail", id],
    queryFn: ({ signal }) => fetchConversation(id as string, signal),
    enabled: id !== null,
    // TASK-2556 — poll like the list: a signoff or decision made elsewhere (MCP,
    // another session) otherwise left the pane `open` until a reload.
    refetchInterval: HEALTH_POLL_MS,
    staleTime: 0,
  });
  return {
    detail: q.data,
    isLoading: q.isLoading,
    isError: q.isError,
    refetch: () => void q.refetch(),
  };
}
