'use client';

import './editor.css';
import {
  isTrigger,
  removeEdges,
  removeNodes,
  autoLayout,
  type FlowDetail,
  type FlowDocument,
  type Issue,
  type NodeType,
  type Position,
  type ValidateResponse,
} from '@flowforge/engine';
import { useReactFlow } from '@xyflow/react';
import { CircleAlert, FlaskConical, History, Redo2, Rocket, Save, Undo2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ApiFailure} from '@/lib/api';
import { api, currentWorkspace } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useRun } from '@/lib/useRun';
import { FlowBadge, Tag } from '@/ui/Status';
import { useToast } from '@/ui/Toasts';
import { copyBlocks, insertBlock, pasteBlocks, type Clip } from './actions';
import { Canvas } from './Canvas';
import { ConflictDialog, EmitDialog, IssuesDialog, PublishDialog, TestDialog, VersionsDialog } from './dialogs';
import { Inspector, type InspectorTab } from './Inspector';
import { mergeIssues, type ServerReport } from './issues';
import { Palette } from './Palette';
import { RunPanel } from './RunPanel';
import { NOTHING, type Selection } from './selection';
import { orderedBlocks, StepList } from './StepList';
import { useDraft, type SaveState } from './useDraft';

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Salvo',
  dirty: 'Alterações não salvas',
  saving: 'Salvando…',
  error: 'Não foi salvo',
  conflict: 'Conflito com outra versão',
};
const PANELS = { steps: 'Passos', canvas: 'Canvas', blocks: 'Blocos', inspector: 'Propriedades' } as const;
type Panel = keyof typeof PANELS;
type Dialog = 'issues' | 'test' | 'publish' | 'versions' | 'emit' | 'conflict' | null;

/** Survives moving between flows in the same tab, so blocks can be pasted across. */
let clipboard: Clip | null = null;

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"], dialog'));

export function Editor({ flow, onFlow, reload }: { flow: FlowDetail; onFlow: (flow: FlowDetail) => void; reload: () => void }) {
  const { can, workspace, me } = useSession();
  const router = useRouter();
  const toast = useToast();
  const canvas = useReactFlow();
  const readOnly = !can('edit') || flow.status === 'archived';
  const draft = useDraft(flow, readOnly);
  const { document } = draft;

  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [tab, setTab] = useState<InspectorTab>('config');
  const [panel, setPanel] = useState<Panel>('canvas');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [follow, setFollow] = useState(true);
  const [serverReport, setServerReport] = useState<ServerReport | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const { run, events, connection, reload: reloadRun } = useRun(runId);

  // Small screens start on the ordered list, which needs no dragging.
  useEffect(() => {
    if (window.matchMedia('(max-width: 56rem)').matches) setPanel('steps');
  }, []);

  useEffect(() => {
    if (draft.conflict) setDialog('conflict');
  }, [draft.conflict]);

  // The server also checks what only it knows, such as missing connections.
  useEffect(() => {
    if (draft.state !== 'saved') return;
    const controller = new AbortController();
    api<ValidateResponse>(`/v1/workflows/${flow.id}/validate`, { method: 'POST', body: { document }, signal: controller.signal }).then(
      (report) => setServerReport({ document, issues: [...report.errors, ...report.warnings] }),
      () => undefined,
    );
    return () => controller.abort();
  }, [draft.state, document, flow.id]);

  const issues = useMemo(() => mergeIssues(document, serverReport), [document, serverReport]);
  const errors = issues.filter((issue) => issue.severity === 'error').length;

  const node = selection.nodes.length === 1 ? document.nodes.find((item) => item.id === selection.nodes[0]) : undefined;
  const step = run?.steps.find((item) => item.nodeId === node?.id);

  const viewCenter = (): Position => {
    const box = stage.current?.getBoundingClientRect();
    if (box?.width && box.height) return canvas.screenToFlowPosition({ x: box.left + box.width / 2 - 100, y: box.top + box.height / 2 - 40 });
    const last = orderedBlocks(document).at(-1);
    return last ? { x: last.position.x + 320, y: last.position.y } : { x: 0, y: 0 };
  };

  const insert = (type: NodeType, position?: Position) => {
    const result = insertBlock(document, type, { selection, center: position ?? viewCenter(), exact: Boolean(position) });
    if (!result.ok) return toast(result.reason, 'error');
    draft.change(() => result.document);
    setSelection({ nodes: [result.id], edges: [] });
    setTab('config');
    setPanel((current) => (current === 'blocks' ? 'inspector' : current));
  };

  const remove = useCallback(
    (nodes: string[], edges: string[]) => {
      if (!nodes.length && !edges.length) return;
      draft.change((current) => removeEdges(removeNodes(current, nodes), edges));
      setSelection(NOTHING);
    },
    [draft],
  );

  const paste = useCallback(
    (clip: Clip) => {
      const result = pasteBlocks(document, clip);
      if (!result.createdIds.length) return toast('O gatilho não pode ser duplicado.', 'error');
      draft.change(() => result.document);
      setSelection({ nodes: result.createdIds, edges: [] });
    },
    [document, draft, toast],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (command && key === 's') {
        event.preventDefault();
        void draft.save();
        return;
      }
      if (typing(event.target)) return;
      if (command && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) draft.redo();
        else draft.undo();
      } else if (command && key === 'y') {
        event.preventDefault();
        draft.redo();
      } else if (command && key === 'a') {
        event.preventDefault();
        setSelection({ nodes: document.nodes.map((item) => item.id), edges: [] });
      } else if (command && key === 'c' && selection.nodes.length && !window.getSelection()?.toString()) {
        clipboard = copyBlocks(document, selection.nodes);
        toast(`${clipboard.nodes.length} bloco(s) copiado(s).`, 'info');
      } else if (command && key === 'v' && clipboard && !readOnly) {
        event.preventDefault();
        paste(clipboard);
      } else if (command && key === 'd' && selection.nodes.length && !readOnly) {
        event.preventDefault();
        paste(copyBlocks(document, selection.nodes));
      } else if ((key === 'delete' || key === 'backspace') && !readOnly) {
        event.preventDefault();
        remove(selection.nodes, selection.edges);
      } else if (key === '/') {
        event.preventDefault();
        // Focus within this event: the next key press may arrive before the next frame.
        flushSync(() => setPanel('blocks'));
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, document, selection, readOnly, paste, remove, toast]);

  /** Jumps to the block and field a problem is about. */
  const go = (issue: Issue) => {
    setDialog(null);
    if (!issue.nodeId) return;
    setSelection({ nodes: [issue.nodeId], edges: [] });
    setTab('config');
    setPanel('inspector');
    void canvas.fitView({ nodes: [{ id: issue.nodeId }], maxZoom: 1, duration: 0 });
    const field = issue.field?.replace(/^config\./, '') ?? (issue.port ? `port:${issue.port}` : 'label');
    // Waits for the panel to render before moving focus into it.
    setTimeout(() => {
      const root = window.document.querySelector('.editor-inspector');
      const target =
        root?.querySelector<HTMLElement>(`[data-field="${CSS.escape(field)}"]`) ??
        root?.querySelector<HTMLElement>(`[data-field="${CSS.escape(field.split('.')[0]!)}"]`);
      target?.closest('details')?.setAttribute('open', '');
      target?.focus();
    }, 80);
  };

  const follows = run?.workflowId === flow.id ? run : undefined;
  const trigger = document.nodes.find((item) => isTrigger(item.type));
  const started = (id: string) => {
    setDialog(null);
    setRunId(id);
    setRunOpen(true);
    setFollow(true);
  };

  const rename = (name: string) => draft.change((current) => ({ ...current, name }), 'name');
  const copyConflict = async () => {
    try {
      const copy: FlowDocument = { ...document, name: `${document.name} (minha cópia)`.slice(0, 120) };
      const created = await api<FlowDetail>('/v1/workflows', { method: 'POST', body: { document: copy } });
      draft.adopt(draft.conflict!.document, draft.conflict!.revision);
      router.push(`/app/flows/${created.id}`);
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
    }
  };
  const lifecycle = (action: 'pause' | 'resume' | 'deactivate') =>
    api<FlowDetail>(`/v1/workflows/${flow.id}/${action}`, { method: 'POST' }).then(
      (next) => {
        onFlow(next);
        toast(action === 'pause' ? 'Fluxo pausado.' : action === 'resume' ? 'Fluxo retomado.' : 'Fluxo desativado.');
      },
      (failure: ApiFailure) => toast(failure.message, 'error'),
    );
  const canOperate = can('operate') || can('publish');

  return (
    <div className="editor" data-panel={panel}>
      <header className="editor-top">
        <div className="editor-title">
          <span className="small muted">{workspace.name}</span>
          <label>
            <span className="sr-only">Nome do fluxo</span>
            <input
              className="name-input"
              value={document.name}
              title={document.name}
              maxLength={120}
              readOnly={readOnly}
              onChange={(event) => rename(event.target.value)}
              onBlur={() => {
                if (!document.name.trim()) rename('Fluxo sem nome');
              }}
            />
          </label>
          <span className="row small">
            <FlowBadge status={flow.status} />
            {flow.activeVersion ? <span>v{flow.activeVersion} publicada</span> : null}
            {flow.unpublishedChanges || draft.state !== 'saved' ? (
              flow.activeVersion ? <Tag tone="warning" label="Alterações não publicadas" /> : null
            ) : null}
            <span role="status" className={draft.state === 'error' || draft.state === 'conflict' ? 'error-text' : 'muted'}>
              {SAVE_LABELS[draft.state]}
              {draft.state === 'error' ? `: ${draft.message}` : ''}
            </span>
          </span>
        </div>
        <div className="editor-actions">
          <button type="button" className="btn btn-icon" disabled={readOnly || !draft.canUndo} onClick={draft.undo} title="Desfazer (Ctrl+Z)">
            <Undo2 size={18} aria-hidden="true" />
            <span className="sr-only">Desfazer</span>
          </button>
          <button type="button" className="btn btn-icon" disabled={readOnly || !draft.canRedo} onClick={draft.redo} title="Refazer (Ctrl+Shift+Z)">
            <Redo2 size={18} aria-hidden="true" />
            <span className="sr-only">Refazer</span>
          </button>
          <button
            type="button"
            className="btn"
            disabled={readOnly}
            onClick={() => (draft.conflict ? setDialog('conflict') : void draft.save())}
          >
            <Save size={18} aria-hidden="true" />
            <span className="wide-label">Salvar agora</span>
          </button>
          <button type="button" className="btn" onClick={() => setDialog('issues')}>
            <CircleAlert size={18} aria-hidden="true" />
            Problemas ({errors})
          </button>
          <button type="button" className="btn" disabled={!can('test') || !trigger} onClick={() => setDialog('test')}>
            <FlaskConical size={18} aria-hidden="true" />
            Testar
          </button>
          <button type="button" className="btn btn-primary" disabled={!can('publish') || flow.status === 'archived'} onClick={() => setDialog('publish')}>
            <Rocket size={18} aria-hidden="true" />
            Publicar
          </button>
          <button type="button" className="btn" onClick={() => setDialog('versions')}>
            <History size={18} aria-hidden="true" />
            <span className="wide-label">Versões</span>
          </button>
          <details className="more">
            <summary className="btn">Mais</summary>
            <div className="more-menu">
              <a className="btn" href={`/v1/workflows/${flow.id}/export?workspace=${currentWorkspace()}`} download>
                Exportar JSON
              </a>
              {me.demo && flow.trigger?.kind === 'webhook' && flow.trigger.active && can('publish') ? (
                <button type="button" className="btn" onClick={() => setDialog('emit')}>
                  Emitir evento de teste
                </button>
              ) : null}
              {canOperate && flow.status === 'active' ? (
                <button type="button" className="btn" onClick={() => void lifecycle('pause')}>
                  Pausar fluxo
                </button>
              ) : null}
              {canOperate && flow.status === 'paused' ? (
                <button type="button" className="btn" onClick={() => void lifecycle('resume')}>
                  Retomar fluxo
                </button>
              ) : null}
              {canOperate && (flow.status === 'active' || flow.status === 'paused') ? (
                <button type="button" className="btn btn-danger" onClick={() => void lifecycle('deactivate')}>
                  {flow.trigger?.kind === 'schedule' ? 'Desativar agendamento' : 'Desativar fluxo'}
                </button>
              ) : null}
            </div>
          </details>
        </div>
      </header>

      {flow.trigger?.active && (flow.trigger.webhookUrl || flow.trigger.schedule) ? (
        <p className="editor-trigger small">
          {flow.trigger.schedule ? (
            <>
              {flow.trigger.schedule.description} ({flow.trigger.schedule.timezone}). Próxima execução: {formatDateTime(flow.trigger.nextRunAt)}.
            </>
          ) : (
            <>
              Webhook ativo em <code>{flow.trigger.webhookUrl}</code>
            </>
          )}
        </p>
      ) : null}
      {draft.recovered ? (
        <div className="notice tone-warning">
          <span>Há alterações que não chegaram a ser salvas neste navegador.</span>
          <button type="button" className="btn" onClick={draft.restoreRecovered}>
            Recuperar
          </button>
          <button type="button" className="btn btn-quiet" onClick={draft.discardRecovered}>
            Descartar
          </button>
        </div>
      ) : null}

      <div className="editor-tabs" role="group" aria-label="Painel visível">
        {(Object.keys(PANELS) as Panel[]).map((id) => (
          <button key={id} type="button" aria-pressed={panel === id} onClick={() => setPanel(id)}>
            {PANELS[id]}
          </button>
        ))}
      </div>

      <div className="editor-main">
        <aside className="editor-palette" aria-label="Blocos">
          <Palette
            searchRef={search}
            disabled={readOnly}
            onInsert={(type) => insert(type)}
            hint={
              selection.edges.length === 1
                ? 'O clique insere o bloco no meio da ligação selecionada.'
                : node
                  ? `O clique adiciona depois de "${node.label}", se houver saída livre.`
                  : 'Arraste para o canvas ou clique para inserir.'
            }
          />
        </aside>
        <div className="editor-steps">
          {/* Built only when shown: each menu checks every other block, on every edit. */}
          {panel === 'steps' ? (
            <StepList
              document={document}
              selected={node?.id}
              onSelect={(id) => setSelection({ nodes: [id], edges: [] })}
              onEdit={(id) => {
                setSelection({ nodes: [id], edges: [] });
                setTab('config');
                setPanel('inspector');
              }}
              change={draft.change}
              issues={issues}
              disabled={readOnly}
            />
          ) : null}
        </div>
        <div className="editor-canvas" ref={stage}>
          {document.nodes.length ? null : <p className="canvas-empty">Comece arrastando um gatilho para cá, ou clique nele em "Blocos".</p>}
          <Canvas
            document={document}
            selection={selection}
            onSelect={setSelection}
            change={draft.change}
            onRefused={(reason) => toast(reason, 'error')}
            onDropBlock={insert}
            onArrange={() => draft.change(autoLayout)}
            issues={issues}
            readOnly={readOnly}
            path={follow && follows ? follows.steps : undefined}
          />
        </div>
        <aside className="editor-inspector" aria-label="Propriedades">
          <Inspector
            document={document}
            node={node}
            tab={tab}
            onTab={setTab}
            change={draft.change}
            issues={issues}
            step={step}
            disabled={readOnly}
            onDelete={(id) => remove([id], [])}
            onDuplicate={(id) => paste(copyBlocks(document, [id]))}
          />
        </aside>
      </div>

      <RunPanel
        document={document}
        flowId={flow.id}
        open={runOpen}
        onToggle={() => setRunOpen(!runOpen)}
        run={follows}
        events={events}
        connection={connection}
        follow={follow}
        onFollow={setFollow}
        onPick={(id) => {
          setRunId(id);
          setRunOpen(true);
        }}
        onChanged={reloadRun}
      />

      {dialog === 'issues' ? <IssuesDialog issues={issues} onGo={go} onClose={() => setDialog(null)} /> : null}
      {dialog === 'test' ? (
        <TestDialog flow={flow} document={document} demo={me.demo} save={draft.save} onStarted={started} onGo={go} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'publish' ? (
        <PublishDialog flow={flow} document={document} draft={draft} onPublished={reload} onGo={go} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'versions' ? (
        <VersionsDialog
          flow={flow}
          canRestore={!readOnly}
          onRestored={(next) => {
            draft.adopt(next.draft.document, next.draft.revision);
            onFlow(next);
            setSelection(NOTHING);
            setDialog(null);
            toast('Versão copiada para o rascunho.');
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'emit' ? (
        <EmitDialog
          flow={flow}
          sample={(trigger?.config.sample as Record<string, unknown>) ?? {}}
          onRun={(id) => {
            setRunId(id);
            setRunOpen(true);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'conflict' && draft.conflict ? (
        <ConflictDialog conflict={draft.conflict} draft={draft} onCopy={() => void copyConflict()} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
