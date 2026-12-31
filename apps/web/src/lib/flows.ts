'use client';

import type { FlowDetail } from '@flowforge/engine';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/ui/Toasts';
import type { ApiFailure } from './api';
import { api } from './api';

/** Creates a flow (empty or from a template) and opens it in the editor. */
export function useCreateFlow() {
  const router = useRouter();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const create = async (body: { name?: string; templateSlug?: string; document?: unknown }) => {
    setCreating(true);
    try {
      const flow = await api<FlowDetail>('/v1/workflows', { method: 'POST', body });
      router.push(`/app/flows/${flow.id}`);
    } catch (error) {
      toast((error as ApiFailure).message, 'error');
      setCreating(false);
    }
  };
  return { create, creating };
}
