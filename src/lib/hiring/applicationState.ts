// Is an application still holding its candidate? A candidate has one active application at a time: a rejected one, or
// one whose offer the candidate declined, leaves them free to be attached to another hiring request.
export function isActiveApplication(a: { status?: string; offerDeclinedAt?: unknown }): boolean {
  return a.status !== "REJECTED" && !a.offerDeclinedAt;
}
