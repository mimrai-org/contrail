/**
 * Sidebar → Chat bridge: the drawer must stop an in-flight generation before
 * deleting a Conversation, but the transport lives inside <Chat>. A DOM event
 * keeps the two decoupled across both hosts (landing overlay and /chat/[id]).
 */
export const STOP_CHAT_EVENT = "contrail:stop-generation";

export function dispatchStopChat(chatId: string) {
  window.dispatchEvent(
    new CustomEvent(STOP_CHAT_EVENT, { detail: { chatId } }),
  );
}

export function onStopChat(chatId: string, handler: () => void): () => void {
  const listener = (event: Event) => {
    if ((event as CustomEvent<{ chatId: string }>).detail?.chatId === chatId) {
      handler();
    }
  };
  window.addEventListener(STOP_CHAT_EVENT, listener);
  return () => window.removeEventListener(STOP_CHAT_EVENT, listener);
}
