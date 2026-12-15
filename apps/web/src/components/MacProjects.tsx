import type { MorningOfferHome } from "../hooks/useMorningOffer.ts";
import type { HomeFilter } from "../utils/homeState.ts";
import type { CompanyHubProps } from "./CompanyHub.tsx";
import type { MutableRefObject } from "react";
import { useState } from "react";
import { ProjectCard, useCompanies } from "./ProjectCards.tsx";
import { RoleMapForm } from "./CompanyHub.tsx";
import { projectSheetRows } from "./ProjectThreadsSheet.tsx";
import { StartProjectCard } from "./StartProjectCard.tsx";

export type MacRoute =
  | { view: "inbox"; key?: string }
  | { view: "project" | "files" | "proposals" | "company"; id: string }
  | { view: "projects" | "start" | "register" | "brain" | "pull" | "push" | "sync" };
export type Selection = { keys: string[]; selected: string | null; scroll: number };
export type InboxPosition = { filter?: HomeFilter; byFilter?: Partial<Record<HomeFilter, Selection>> };
export interface MacProps extends CompanyHubProps {
  phone?: { drawer: () => void; search: () => void; inspector: () => void };
  route: MacRoute;
  navigate: (route: MacRoute | null) => void;
  error: string | null;
  position: MutableRefObject<InboxPosition>;
  onHealth: () => void;
  recent: string[];
  verdict: MorningOfferHome["verdict"];
  onUsage?: () => void;
  onReadBrief: (date?: string) => void;
  onArchive: (id: string, archived: boolean) => void;
}

export const titles: Record<MacRoute["view"], string> = {
  inbox: "Inbox",
  projects: "Projects",
  project: "Project threads",
  files: "File map",
  proposals: "Proposals",
  company: "Project proposals",
  start: "Start a project",
  register: "Register repository",
  brain: "Global Brain",
  pull: "Pull Global Brain",
  sync: "Sync Global Brain",
  push: "Push Global Brain"
};

export function MacProjects(p: MacProps) {
  const { route, navigate, workspaces } = p;
  const ws = "id" in route ? workspaces.find((w) => w.id === route.id) : undefined;
  const [pending, register] = useState<string | null>(null);
  const repos = p.discovered.filter((r) => !r.registered && !workspaces.some((w) => w.path === r.path));
  const back = () => navigate(ws && !p.phone ? { view: "project", id: ws.id } : { view: "projects" });
  const start = (
    <StartProjectCard
      prominent
      agents={p.agents}
      accounts={p.accounts}
      onStart={async (...args) => {
        await p.onStartProject(...args);
        navigate(null);
      }}
    />
  );
  switch (route.view) {
    case "projects":
      return (
        <>
          {workspaces.map((w) =>
            p.phone ? (
              <section key={w.id} className="space-y-2 border-b border-hairline pb-3">
                <ProjectActions {...p} workspace={w} />
              </section>
            ) : (
              <button
                key={w.id}
                data-project-choice={w.id}
                className="btn w-full justify-between"
                onClick={() => navigate({ view: "project", id: w.id })}
              >
                {w.name}
              </button>
            )
          )}
          {workspaces.some((w) => w.kind === "repo") ? (
            <button className="btn" onClick={() => navigate({ view: "start" })}>
              Start a project
            </button>
          ) : (
            start
          )}
          <button className="btn ml-2" onClick={() => navigate({ view: "register" })}>
            Register repository
          </button>
          {p.phone && (
            <div className="flex flex-wrap gap-2">
              <button className="btn" onClick={p.phone.drawer}>
                Open drawer
              </button>
              <button className="btn" onClick={p.phone.search}>
                Search or jump to…
              </button>
              <button className="btn" onClick={p.phone.inspector}>
                Inspector
              </button>
              {(["brain", "pull", "sync", "push"] as const).map((view) => (
                <button key={view} className="btn" onClick={() => navigate({ view })}>
                  {titles[view]}
                </button>
              ))}
            </div>
          )}
        </>
      );
    case "start":
      return start;
    case "register":
      return (
        <>
          {!repos.length && <p>No unregistered repositories found.</p>}
          {repos.map((r) => (
            <button
              key={r.path}
              className="btn h-auto w-full break-all text-left"
              disabled={!!pending}
              onClick={async () => {
                register(r.path);
                try {
                  await p.onRegisterRepo(r);
                } finally {
                  register(null);
                }
              }}
            >
              {r.name} · {r.path}
            </button>
          ))}
          {!p.phone && (
            <button className="btn" onClick={back}>
              Projects
            </button>
          )}
        </>
      );
    case "company":
      return <Proposals companyId={route.id} />;
    case "project":
    case "files":
    case "proposals": {
      if (!ws)
        return (
          <>
            <p>Project unavailable. Your draft has not moved.</p>
            {!p.phone && (
              <button className="btn" onClick={back}>
                Projects
              </button>
            )}
          </>
        );

      if (route.view === "files")
        return (
          <>
            <h2>{ws.name}</h2>
            <RoleMapForm workspace={ws} onSave={(roles) => p.onSaveRoles(ws.id, roles)} onClose={back} />
          </>
        );
      if (route.view === "proposals")
        return (
          <>
            <h2>{ws.name}</h2>
            <Proposals workspaceId={ws.id} />
            {p.pendingReviewItems?.some((i) => i.workspaceId === ws.id) && (
              <button
                className="btn"
                onClick={() => {
                  navigate(null);
                  p.onReviewProposals?.({ workspaceId: ws.id });
                }}
              >
                Review suggested changes
              </button>
            )}
            {!p.phone && (
              <button className="btn" onClick={back}>
                Back to project
              </button>
            )}
          </>
        );
      return <ProjectActions {...p} workspace={ws} />;
    }
    default:
      return <Brain {...p} />;
  }
}

function ProjectActions(p: MacProps & { workspace: MacProps["workspaces"][number] }) {
  const { workspace: ws, navigate } = p;
  const rows =
    p.phone && p.statusQueues
      ? projectSheetRows(p.threads, ws.id, p.statusQueues)
      : p.threads.filter((t) => t.workspaceId === ws.id && !t.archivedAt).map((thread) => ({ thread, line: undefined }));
  return (
    <>
      <h2 className="font-semibold">{ws.name}</h2>
      <div className="flex flex-wrap gap-2">
        <button
          className="btn btn-primary"
          aria-label={p.phone ? `New thread in ${ws.name}` : undefined}
          onClick={() => p.onNewThread(ws.id)}
        >
          New thread
        </button>
        {ws.kind === "repo" && (
          <>
            <button
              data-edit-map
              aria-label={p.phone ? `File map for ${ws.name}` : undefined}
              className="btn"
              onClick={() => navigate({ view: "files", id: ws.id })}
            >
              File map
            </button>
            <button
              className="btn"
              aria-label={p.phone ? `Proposals for ${ws.name}` : undefined}
              onClick={() => navigate({ view: "proposals", id: ws.id })}
            >
              Proposals
            </button>
          </>
        )}
      </div>
      <div
        data-craft={p.phone ? "sidebar-row" : undefined}
        className={p.phone ? "" : "max-h-[40vh] overflow-auto"}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
          const el = e.target as HTMLElement;
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            ((e.key === "ArrowUp" ? el.previousElementSibling : el.nextElementSibling) as HTMLElement | null)?.focus();
          }
        }}
      >
        {!rows.length && <p>No threads yet.</p>}
        {rows.map(({ thread: t, line }) => (
          <button
            key={t.id}
            className="block w-full truncate rounded-lg px-3 py-2 text-left hover:bg-surface-hover"
            onClick={() => p.onOpenThread?.(t)}
          >
            {t.title}
            {line && <span className="block truncate text-meta text-fg-2">{line}</span>}
          </button>
        ))}
      </div>
      {!p.phone && (
        <button className="btn btn-ghost" onClick={() => navigate({ view: "projects" })}>
          All projects
        </button>
      )}
    </>
  );
}

function Proposals({ companyId, workspaceId }: { companyId?: string; workspaceId?: string }) {
  const { projects, status, replace, load } = useCompanies();
  const matches = projects.filter((c) => (companyId ? c.id === companyId : workspaceId && c.workspaceId === workspaceId));
  return matches.length ? (
    <>
      {matches.map((c) => (
        <ProjectCard key={c.id} project={c} onChanged={replace} onStale={load} />
      ))}
    </>
  ) : (
    <p role="status">{status}</p>
  );
}

function Brain(p: MacProps) {
  const { brainSyncStatus: s, brainSyncBusy: busy, lastBrainSyncResult: result } = p;
  const [confirmedStatus, setConfirmation] = useState<typeof s>(null);
  const confirm = !!s && s === confirmedStatus;
  const remote = s?.remoteConfigured && s.remoteOwnerAllowed;
  const push = remote && (s.ahead > 0 || result?.pushSkippedReason?.includes("confirmPush"));
  return (
    <>
      <p>Global Brain · Markdown across all projects</p>
      {s?.isGitRepo ? (
        <>
          <p>
            {s.branch} · {s.ahead} ahead · {s.behind} behind · {s.markdownChanges.length} Markdown changes
          </p>
          {!remote && <p>Remote missing or owner not allowed.</p>}
          {s.blockedNonMarkdown.map((path) => (
            <p key={path} className="break-all">
              Blocked · {path}
            </p>
          ))}
          {result && (
            <p role="status">
              {result.pushSkippedReason ||
                (result.pushed ? "Pushed" : result.committed ? "Committed locally" : result.pulled ? "Pulled" : "Up to date")}
            </p>
          )}
          <div className="flex gap-2">
            <button className="btn" disabled={busy || !remote} onClick={() => void p.onSyncBrain("pull", false)}>
              Pull
            </button>
            <button className="btn" disabled={busy} onClick={() => void p.onSyncBrain("sync", false)}>
              Sync
            </button>
            {push && !confirm && (
              <button className="btn" disabled={busy} onClick={() => setConfirmation(s)}>
                Push
              </button>
            )}
            {push && confirm && (
              <>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setConfirmation(null);
                    void p.onSyncBrain("push", true);
                  }}
                >
                  Confirm push
                </button>
                <button className="btn" onClick={() => setConfirmation(null)}>
                  Cancel
                </button>
              </>
            )}
          </div>
          {remote && !push && <p>Nothing ready to push. Sync local changes first.</p>}
        </>
      ) : (
        <p>Brain sync unavailable.</p>
      )}
      <button
        className="btn"
        onClick={() => {
          p.navigate(null);
          p.onOpenBrainTab();
        }}
      >
        Inspect Global Brain
      </button>
    </>
  );
}
