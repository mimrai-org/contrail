"use client";

import {
	BookOpenIcon,
	FlaskConicalIcon,
	PanelLeftIcon,
	PlusIcon,
	Trash2Icon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";

import { listMyConversations, removeConversation } from "../app/actions";
import { dispatchStopChat } from "../lib/chat-events";
import { newChatId } from "../lib/chat-id";

type Item = { id: string; title: string | null; updatedAt: Date | string };

/** lucide dropped brand icons — the GitHub mark ships inline instead. */
function GitHubMark(props: React.SVGProps<SVGSVGElement>) {
	return (
		<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden {...props}>
			<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
		</svg>
	);
}

const drawerLinkClass =
	"inline-flex size-7 items-center justify-center rounded-full text-neutral-500 transition-colors hover:text-neutral-100 [&_svg]:size-4";

/**
 * Conversations drawer: a fixed top-left trigger + an overlay that slides over
 * the chat. Never a layout panel — the flow must feel continuous, so nothing
 * behind it moves. On the landing (`appear="synced"`) the trigger fades in on
 * the exact timing of the chat's entrance, taking over the corner the sound
 * toggle vacates as the ASCII plane fades out.
 *
 * The list is fetched on every open: it is small (≤50 rows, no transcript
 * column) and this keeps titles fresh without threading refresh hooks through
 * the hosts.
 */
export function ConversationSidebar({
	activeChatId,
	appear = "instant",
}: {
	activeChatId: string;
	appear?: "instant" | "synced";
}) {
	const router = useRouter();
	const [open, setOpen] = useState(false);
	const [items, setItems] = useState<Item[] | null>(null);
	const [pendingDelete, setPendingDelete] = useState<Item | null>(null);
	// Single-owner hover state instead of per-item CSS :hover — Safari leaves
	// stale :hover on fast pointer moves, which left trash icons stuck visible
	// on rows the pointer had already left. One id → at most one lit row, and
	// the list's mouseleave always clears it.
	const [hoveredId, setHoveredId] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		let alive = true;
		void listMyConversations().then((rows) => {
			if (alive) setItems(rows);
		});
		return () => {
			alive = false;
		};
	}, [open]);

	const goTo = (id: string) => {
		setOpen(false);
		if (id !== activeChatId) router.push(`/chat/${id}`);
	};

	const startNew = () => {
		setOpen(false);
		router.push(`/chat/${newChatId()}`);
	};

	const confirmDelete = async () => {
		const target = pendingDelete;
		if (!target) return;
		setPendingDelete(null);
		// A streaming chat must stop before its Session closes — otherwise the run
		// keeps generating for nobody. No-op when the chat is idle or unmounted.
		dispatchStopChat(target.id);
		setItems((prev) => prev?.filter((item) => item.id !== target.id) ?? prev);
		await removeConversation(target.id);
		if (target.id === activeChatId) {
			setOpen(false);
			// Land on a fresh empty chat: same black canvas, no page-change feel.
			router.push(`/chat/${newChatId()}`);
		}
	};

	return (
		<>
			<motion.div
				initial={appear === "synced" ? { opacity: 0, y: -8 } : false}
				animate={{ opacity: 1, y: 0 }}
				transition={
					appear === "synced" ? { delay: 0.35, duration: 0.5 } : { duration: 0 }
				}
				className="fixed top-6 left-6 z-40 sm:top-8 sm:left-8"
			>
				<Button
					variant="ghost"
					size="icon-sm"
					onClick={() => setOpen(true)}
					aria-label="Open conversations"
					className="rounded-full border border-white/10 text-neutral-400 hover:text-neutral-100"
				>
					<PanelLeftIcon />
				</Button>
			</motion.div>

			<AnimatePresence>
				{open ? (
					<>
						<motion.div
							key="backdrop"
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0 }}
							transition={{ duration: 0.2 }}
							className="fixed inset-0 z-40 bg-black/90"
							onClick={() => setOpen(false)}
						/>
						<motion.aside
							key="drawer"
							initial={{ x: -300 }}
							animate={{ x: 0 }}
							exit={{ x: -300 }}
							transition={{ type: "spring", stiffness: 380, damping: 38 }}
							className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col border-r border-white/20 bg-neutral-950 shadow-2xl shadow-black"
						>
							<div className="flex items-center justify-between px-4 pt-5 pb-2">
								<span className="font-mono text-[11px] font-medium tracking-[0.25em] text-neutral-500 uppercase">
									Recents
								</span>
								<Button
									variant="ghost"
									size="icon-sm"
									onClick={startNew}
									aria-label="New chat"
									className="rounded-full text-neutral-400 hover:text-neutral-100"
								>
									<PlusIcon />
								</Button>
							</div>
							<ul
									className="flex-1 overflow-y-auto px-2 pb-4"
									onMouseLeave={() => setHoveredId(null)}
								>
								{items === null ? (
									<li className="px-3 py-2 text-sm text-neutral-600">
										Loading…
									</li>
								) : items.length === 0 ? (
									<li className="px-3 py-2 text-sm text-neutral-600">
										No conversations yet.
									</li>
								) : (
									items.map((item) => {
											const lit =
												hoveredId === item.id || pendingDelete?.id === item.id;
											return (
												<li
													key={item.id}
													onMouseEnter={() => setHoveredId(item.id)}
													className={cn(
														"flex items-center rounded-lg pr-1.5 transition-colors duration-150",
														lit && "bg-white/5",
														item.id === activeChatId && "bg-white/10",
													)}
												>
													<button
														onClick={() => goTo(item.id)}
														onFocus={() => setHoveredId(item.id)}
														className={cn(
															"min-w-0 flex-1 truncate px-3 py-2 text-left text-sm text-neutral-300",
															item.id === activeChatId && "text-neutral-100",
														)}
													>
														{item.title ?? "Untitled chat"}
													</button>
													{/* Always mounted (no reflow on reveal); only opacity
													    animates, driven by the single hover owner above. */}
													<motion.span
														animate={{ opacity: lit ? 1 : 0 }}
														transition={{ duration: 0.12, ease: "easeOut" }}
														className="shrink-0"
													>
														<Button
															variant="ghost"
															size="icon-sm"
															aria-label="Delete conversation"
															tabIndex={lit ? 0 : -1}
															onFocus={() => setHoveredId(item.id)}
															onClick={() => setPendingDelete(item)}
															className="size-6 rounded-md text-neutral-400 hover:text-red-400"
														>
															<Trash2Icon className="size-3.5" />
														</Button>
													</motion.span>
												</li>
											);
										})
								)}
							</ul>
							{/* The landing nav's links live here once the journey chrome
                  retires — same three destinations, icon form. */}
							<div className="flex items-center gap-2 border-t border-white/10 px-4 py-3">
								<a
									href="https://github.com/mimrai-org/contrail"
									target="_blank"
									rel="noreferrer"
									aria-label="GitHub repository"
									title="GitHub"
									className={drawerLinkClass}
								>
									<GitHubMark />
								</a>
								<Link
									href="/docs"
									aria-label="Docs"
									title="Docs"
									className={drawerLinkClass}
								>
									<BookOpenIcon />
								</Link>
								<Link
									href="/playground"
									aria-label="Playground"
									title="Playground"
									className={drawerLinkClass}
								>
									<FlaskConicalIcon />
								</Link>
							</div>
						</motion.aside>
					</>
				) : null}
			</AnimatePresence>

			<AlertDialog
				open={pendingDelete !== null}
				onOpenChange={(next) => {
					if (!next) setPendingDelete(null);
				}}
			>
				{/* Portaled outside the .dark main — re-scope the theme locally. */}
				<AlertDialogContent className="dark">
					<AlertDialogHeader>
						<AlertDialogTitle>Delete this conversation?</AlertDialogTitle>
						<AlertDialogDescription>
							“{pendingDelete?.title ?? "Untitled chat"}” will be permanently
							removed. This cannot be undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => void confirmDelete()}
						>
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
