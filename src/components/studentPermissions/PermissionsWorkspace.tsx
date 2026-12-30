"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Inbox,
  ListChecks,
  PlusCircle,
  Route,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { countRequests, workAs, type ListView } from "./api";
import { ConfigPanel } from "./ConfigPanel";
import { PermissionRegister } from "./PermissionRegister";
import { RequestForm } from "./RequestForm";
import { RequestList } from "./RequestList";

// One workspace, composed per role. Each role page just says which tabs it has:
//   student   - raise a request for myself, track mine
//   faculty   - raise one for students, track mine, approve what's routed to me (class incharge)
//   approver  - inbox, oversight of the department(s), routing configuration (Principal / delegated HOD)

export type PermissionTab =
  | "new"
  | "mine"
  | "inbox"
  | "oversight"
  | "register"
  | "routing";

type TabMeta = {
  /** Full label — shown from `sm` upwards. */
  label: string;
  /** Short label — shown on phones where space is tight. */
  short: string;
  icon: LucideIcon;
};

const TABS: Record<PermissionTab, TabMeta> = {
  new: { label: "New Request", short: "New", icon: PlusCircle },
  mine: { label: "Permission History", short: "History", icon: ListChecks },
  inbox: { label: "Pending", short: "Inbox", icon: Inbox },
  oversight: { label: "All Requests", short: "All", icon: ShieldCheck },
  register: { label: "Permissions", short: "Permissions", icon: Users },
  routing: { label: "Routing", short: "Routing", icon: Route },
};

/** Tabs whose count is worth showing on the tab itself. */
const COUNTED: Partial<Record<PermissionTab, ListView>> = {
  inbox: "inbox",
  oversight: "oversight",
  mine: "mine",
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PermissionsWorkspace({
  mode,
  tabs,
  title,
  description,
}: {
  mode: "student" | "faculty";
  tabs: PermissionTab[];
  title: string;
  description: string;
}) {
  const qc = useQueryClient();

  // The page opens on a list (history, or the pending inbox), never straight on the form: the form shows only once
  // the person chooses New Request.
  const [tab, setTab] = useState<PermissionTab>(() => tabs.find((t) => t !== "new") ?? tabs[0]);

  const [version, setVersion] = useState(0); // remounts the lists after a new request
  // Routing stays mounted once opened, so unsaved changes survive a look at another tab.
  const [routingOpened, setRoutingOpened] = useState(false);
  if (tab === "routing" && !routingOpened) setRoutingOpened(true);

  // Count badges for the decision-bearing tabs, refreshed alongside the lists.
  const countable = useMemo(
    () => tabs.filter((t) => COUNTED[t]),
    [tabs],
  );

  const { data: counts } = useQuery({
    queryKey: ["student-permissions", "counts", countable.join(","), workAs()],
    queryFn: async () => {
      const entries = await Promise.all(
        countable.map(
          async (t) => [t, await countRequests(COUNTED[t]!)] as const,
        ),
      );
      return Object.fromEntries(entries) as Record<string, { count: number; more: boolean }>;
    },
    enabled: countable.length > 0,
    staleTime: 15_000,
  });

  // --- Horizontal-scroll affordances -------------------------------------
  // On phones the tab strip scrolls sideways; show gradient fades on the
  // edges that still have hidden tabs so users know to swipe.
  const tablistRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const syncEdges = useCallback(() => {
    const el = tablistRef.current;
    if (!el) return;
    const { scrollLeft, clientWidth, scrollWidth } = el;
    const left = scrollLeft > 4;
    const right = scrollLeft + clientWidth < scrollWidth - 4;
    setEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useEffect(() => {
    const el = tablistRef.current;
    if (!el) return;
    syncEdges();
    el.addEventListener("scroll", syncEdges, { passive: true });
    const ro = new ResizeObserver(syncEdges);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", syncEdges);
      ro.disconnect();
    };
  }, [syncEdges]);

  // Re-measure whenever the visible tab set changes.
  useEffect(() => {
    syncEdges();
  }, [tabs.length, syncEdges]);

  // --- Handlers ----------------------------------------------------------
  const selectTab = useCallback(
    (t: PermissionTab, e: ReactMouseEvent<HTMLButtonElement>) => {
      setTab(t);
      // On a phone the tab row scrolls sideways: keep the chosen tab in view.
      e.currentTarget.scrollIntoView({
        inline: "center",
        block: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    },
    [],
  );

  // Roving arrow-key navigation between tabs (Home / End jump to the ends).
  const handleTablistKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (tabs.length === 0) return;
      const i = tabs.indexOf(tab);
      let next: number | null = null;
      if (e.key === "ArrowRight") next = i + 1;
      else if (e.key === "ArrowLeft") next = i - 1;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      const target =
        tabs[(next + tabs.length) % tabs.length];
      setTab(target);
      requestAnimationFrame(() =>
        document.getElementById(`perm-tab-${target}`)?.focus(),
      );
    },
    [tabs, tab],
  );

  const handleCreated = useCallback(() => {
    setVersion((v) => v + 1);
    void qc.invalidateQueries();
    setTab(tabs.includes("mine") ? "mine" : tabs[0]);
  }, [qc, tabs]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title={title} description={description} />

      {/* Sticky so the tab bar stays reachable while scrolling long lists. */}
      <div className="relative sticky top-0 z-20 border-b bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 left-0 z-10 w-6 bg-gradient-to-r from-background to-transparent transition-opacity duration-200 sm:w-8 ${
            edges.left ? "opacity-100" : "opacity-0"
          }`}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-background to-transparent transition-opacity duration-200 sm:w-8 ${
            edges.right ? "opacity-100" : "opacity-0"
          }`}
        />

        <div
          ref={tablistRef}
          role="tablist"
          aria-label={title}
          aria-orientation="horizontal"
          onKeyDown={handleTablistKeyDown}
          className="flex snap-x items-stretch gap-0.5 overflow-x-auto overscroll-x-contain whitespace-nowrap scrollbar-none sm:gap-1"
        >
          {tabs.map((t) => {
            const meta = TABS[t];
            const Icon = meta.icon;
            const count = counts?.[t];
            const selected = tab === t;

            return (
              <button
                key={t}
                role="tab"
                id={`perm-tab-${t}`}
                aria-selected={selected}
                aria-controls={`perm-panel-${t}`}
                tabIndex={selected ? 0 : -1}
                onClick={(e) => selectTab(t, e)}
                className={`inline-flex min-h-11 shrink-0 touch-manipulation snap-start select-none items-center gap-1.5 rounded-t-md border-b-2 px-3 py-2.5 text-sm transition-colors -mb-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-10 sm:gap-2 sm:px-3.5 ${
                  selected
                    ? "border-primary bg-primary/5 font-medium text-primary"
                    : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{meta.label}</span>
                <span className="sm:hidden">{meta.short}</span>
                {count && count.count > 0 && (
                  <>
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold leading-none tabular-nums ${
                        selected
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {count.more ? `${count.count}+` : count.count}
                    </span>
                    <span className="sr-only">{`, ${count.more ? "more than " : ""}${count.count} pending`}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div
        key={tab}
        hidden={tab === "routing"}
        role="tabpanel"
        id={tab === "routing" ? undefined : `perm-panel-${tab}`}
        aria-labelledby={`perm-tab-${tab}`}
        tabIndex={0}
        className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150"
      >
        {tab === "new" && <RequestForm mode={mode} onCreated={handleCreated} />}
        {tab === "mine" && (
          <RequestList
            key={`mine-${version}`}
            view="mine"
            empty="You haven't raised any permission requests yet."
          />
        )}
        {tab === "inbox" && (
          <RequestList
            key="inbox"
            view="inbox"
            empty="No permissions are waiting for your approval."
          />
        )}
        {tab === "oversight" && (
          <RequestList
            key="oversight"
            view="oversight"
            empty="No requests in your scope yet."
          />
        )}
        {tab === "register" && <PermissionRegister />}
      </div>
      {routingOpened && (
        <div hidden={tab !== "routing"} role="tabpanel" id="perm-panel-routing" aria-labelledby="perm-tab-routing">
          <ConfigPanel />
        </div>
      )}
    </div>
  );
}