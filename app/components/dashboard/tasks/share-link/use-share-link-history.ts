"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { getMostRecentShareLink } from "./share-link-client";

/*
  PHASE 5F REAL PREVIEW DEFECT FIX -- resolves whether a project has a
  historical (typically revoked) share link whose Client Communication
  History remains reachable, for the exact case
  `get_share_link_management_state` cannot answer: it deliberately
  excludes revoked links from what it calls "managed" (correct for its
  own "what can I activate/reconfigure" purpose), which previously left
  the owner with no way at all to reopen Client Communication History
  once their only link was revoked.

  Deliberately its own small, isolated hook -- mirrors
  useOwnerShareMessages's own isolation rationale exactly: a failure
  here must never affect the Share panel's core management state, and
  this is fetched only as a fallback (`enabled` should be
  `!managedLink && state.isOpen`), never on an interval.
*/

export type ShareLinkHistoryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; linkId: string | null; state: string | null }
  | { status: "error" };

async function readLinkHistory(projectId: string): Promise<ShareLinkHistoryState> {
  try {
    const { linkId, state } = await getMostRecentShareLink(projectId);
    return { status: "loaded", linkId, state };
  } catch {
    // History is incidental to the panel's primary management request.
    return { status: "error" };
  }
}

export function useShareLinkHistory(projectId: string | null, enabled: boolean) {
  const [state, setState] = useState<ShareLinkHistoryState>({
    status: enabled && projectId ? "loading" : "idle",
  });
  const [source, setSource] = useState({ projectId, enabled });
  if (source.projectId !== projectId || source.enabled !== enabled) {
    setSource({ projectId, enabled });
    if (source.projectId !== projectId || enabled) {
      setState({ status: enabled && projectId ? "loading" : "idle" });
    }
  }
  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const load = useCallback(async (requestedProjectId: string) => {
    const requestId = ++requestIdRef.current;
    const nextState = await readLinkHistory(requestedProjectId);
    if (requestIdRef.current === requestId && isMountedRef.current) setState(nextState);
  }, []);

  const refetch = useCallback(async () => {
    if (!projectId) return;
    setState({ status: "loading" });
    await load(projectId);
  }, [load, projectId]);

  useEffect(() => {
    if (!enabled || !projectId) return;
    void load(projectId);
    return () => { requestIdRef.current += 1; };
  }, [enabled, load, projectId]);

  return { state, refetch };
}
