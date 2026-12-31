'use client';

import type { FlowDetail } from '@flowforge/engine';
import { ReactFlowProvider } from '@xyflow/react';
import { useParams } from 'next/navigation';
import { Editor } from '@/editor/Editor';
import { useResource } from '@/lib/resource';
import { ErrorState, Loading } from '@/ui/States';

export default function FlowEditorPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload, setData } = useResource<FlowDetail>(`/v1/workflows/${id}`);
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || data.id !== id) return <Loading />;
  return (
    <ReactFlowProvider>
      <Editor key={data.id} flow={data} onFlow={setData} reload={reload} />
    </ReactFlowProvider>
  );
}
