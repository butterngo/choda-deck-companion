import { getJson, postJson } from "./fetch";

// TASK-1570 — conversations. Mirror of the adapter's GET /conversations (list,
// TASK-1158) and GET /conversations/:id (detail, TASK-1568). Field names follow
// the domain types verbatim — `authorName`, not `author` — because the adapter
// passes domain objects straight through.
export interface ConversationSummary {
  id: string;
  projectId: string;
  title: string;
  status: string;
  createdBy: string;
  decisionSummary: string | null;
  signedOff: string[];
  createdAt: string;
  decidedAt: string | null;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  authorName: string;
  content: string;
  kind: "message" | "decision" | "signoff";
  readBy: string[];
  createdAt: string;
}

export interface ConversationParticipant {
  conversationId: string;
  name: string;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ConversationMessage[];
  participants: ConversationParticipant[];
}

export function fetchConversation(id: string, signal?: AbortSignal): Promise<ConversationDetail> {
  return getJson<ConversationDetail>(`/conversations/${encodeURIComponent(id)}`, signal);
}

// TASK-2550 — the two writes that settle a conversation: record its decision
// (POST /conversations/:id/decide, TASK-2541) and sign off as one participant
// (POST /conversations/:id/signoff, TASK-2549). A thread folds to `decided`
// only once it has a decision and every participant has signed off.
export function decideConversation(id: string, decision: string): Promise<{ conversation: ConversationSummary }> {
  return postJson(`/conversations/${encodeURIComponent(id)}/decide`, { decision });
}

export function signoffConversation(
  id: string,
  name: string,
): Promise<{ conversation: ConversationSummary; signedOff: string[]; decided: boolean }> {
  return postJson(`/conversations/${encodeURIComponent(id)}/signoff`, { name });
}
