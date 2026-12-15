import { useRef, useState } from "react";
import type { BrainSyncResult, BrainSyncStatus, ContextPayload, DecisionRecord, LessonRecord, ReviewItemRecord, RoleSourceView } from "../../types.ts";
import type { CaptureDraft } from "../../components/CaptureModal.tsx";

export function useBrainState() {
  const [contextData, setContextData] = useState<ContextPayload | null>(null);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [lessons, setLessons] = useState<LessonRecord[]>([]);
  const [decisionsSource, setDecisionsSource] = useState<RoleSourceView | null>(null);
  const [lessonsSource, setLessonsSource] = useState<RoleSourceView | null>(null);
  const [reviewItems, setReviewItems] = useState<ReviewItemRecord[]>([]);
  const [brainSyncStatus, setBrainSyncStatus] = useState<BrainSyncStatus | null>(null);
  const [lastBrainSyncResult, setLastBrainSyncResult] = useState<BrainSyncResult | null>(null);
  const [brainSyncBusy, setBrainSyncBusy] = useState(false);
  const [captureModalOpen, setCaptureModalOpen] = useState(false);
  const [captureDraft, setCaptureDraft] = useState<CaptureDraft | null>(null);
  const [decisionModalOpen, setDecisionModalOpen] = useState(false);
  const [decisionModalTopic, setDecisionModalTopic] = useState<string | null>(null);
  const [distillSheetOpen, setDistillSheetOpen] = useState(false);
  const [reviewSheetTarget, setReviewSheetTarget] = useState<{
    workspaceId: string;
    threadId: string | null;
    items: ReviewItemRecord[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const reviewLoadSeqRef = useRef(0);
  const [distillBusy, setDistillBusy] = useState(false);
  const [distillOfferTick, setDistillOfferTick] = useState(0);
  return { setContextData, setDecisions, setDecisionsSource, setLessons, setLessonsSource, setReviewItems, setBrainSyncStatus, setDistillOfferTick, setCaptureDraft, setCaptureModalOpen, setBrainSyncBusy, setLastBrainSyncResult, distillBusy, setDistillBusy, setReviewSheetTarget, setDistillSheetOpen, reviewLoadSeqRef, distillOfferTick, reviewItems, setDecisionModalTopic, setDecisionModalOpen, brainSyncStatus, brainSyncBusy, lastBrainSyncResult, contextData, decisions, lessons, decisionsSource, lessonsSource, captureModalOpen, captureDraft, decisionModalOpen, decisionModalTopic, distillSheetOpen, reviewSheetTarget };
}
