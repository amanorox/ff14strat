import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Film, Loader2, X } from 'lucide-react';
import { evaluateFrame } from '../engine/interpolate';
import { StrategyPlan } from '../types/strategy';
import {
  composeVideoFrame,
  downloadBlobSafely,
  pickSupportedVideoMimeType,
  preparePlanForVideoExport,
  rasterizeSvgElement,
  VIDEO_BITRATE,
  VIDEO_FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from '../utils/videoExport';
import { ArenaCanvas, DEFAULT_VIEWPORT } from './ArenaCanvas';

interface VideoExportModalProps {
  plan: StrategyPlan;
  focusActorId: string | null;
  showJobNames: boolean;
  showTrajectories: boolean;
  playbackRate: number;
  rotation?: number;
  onComplete: (filename: string) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}

const noop = () => {};

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export const VideoExportModal: React.FC<VideoExportModalProps> = ({
  plan,
  focusActorId,
  showJobNames,
  showTrajectories,
  playbackRate,
  rotation = 0,
  onComplete,
  onCancel,
  onError,
}) => {
  const [preparedPlan, setPreparedPlan] = useState<StrategyPlan>(plan);
  const [exportTime, setExportTime] = useState<number>(0);
  const [statusText, setStatusText] = useState<string>('書き出しを準備中...');
  const [progress, setProgress] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const cancelledRef = useRef<boolean>(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const exportFrame = useMemo(
    () => evaluateFrame(preparedPlan, exportTime),
    [preparedPlan, exportTime]
  );

  // Store latest callbacks in refs so the export effect runs once per modal open
  const callbacksRef = useRef({ onComplete, onCancel, onError });
  callbacksRef.current = { onComplete, onCancel, onError };

  useEffect(() => {
    let effectCancelled = false;
    cancelledRef.current = false;
    const isCancelled = () => effectCancelled || cancelledRef.current;

    const runExport = async () => {
      let stream: MediaStream | null = null;
      let recorder: MediaRecorder | null = null;

      try {
        const mimeChoice = pickSupportedVideoMimeType();
        if (!mimeChoice) {
          callbacksRef.current.onError('このブラウザは動画書き出し（MediaRecorder）に対応していません');
          return;
        }

        const safePlan = await preparePlanForVideoExport(plan);
        if (isCancelled()) return;
        setPreparedPlan(safePlan);
        setExportTime(0);
        await waitForPaint();
        if (isCancelled()) return;

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) {
          callbacksRef.current.onError('録画用キャンバスの初期化に失敗しました');
          return;
        }

        const getSvg = (): SVGSVGElement | null =>
          svgContainerRef.current?.querySelector('svg') ?? null;

        const firstSvg = getSvg();
        if (!firstSvg) {
          callbacksRef.current.onError('SVGアリーナの取得に失敗しました');
          return;
        }

        const svgRenderSize = 892;

        // Draw the very first frame BEFORE captureStream() (required for Firefox reliability)
        const firstFrame = evaluateFrame(safePlan, 0);
        const firstImg = await rasterizeSvgElement(firstSvg, svgRenderSize, svgRenderSize);
        if (isCancelled()) return;
        composeVideoFrame(ctx, {
          plan: safePlan,
          frame: firstFrame,
          svgImage: firstImg,
          currentTime: 0,
          focusActorId,
          playbackRate,
        });

        // Create capture stream & MediaRecorder
        stream = canvas.captureStream(VIDEO_FPS);
        streamRef.current = stream;

        const createRecorder = (): MediaRecorder => {
          const baseOptions: MediaRecorderOptions = {};
          if (mimeChoice.mimeType) {
            baseOptions.mimeType = mimeChoice.mimeType;
          }
          try {
            return new MediaRecorder(stream!, {
              ...baseOptions,
              videoBitsPerSecond: VIDEO_BITRATE,
            });
          } catch {
            try {
              return new MediaRecorder(stream!, baseOptions);
            } catch {
              return new MediaRecorder(stream!);
            }
          }
        };

        recorder = createRecorder();
        recorderRef.current = recorder;

        const chunks: Blob[] = [];
        recorder.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) {
            chunks.push(ev.data);
          }
        };

        const stoppedPromise = new Promise<void>((resolve, reject) => {
          recorder!.onstop = () => resolve();
          recorder!.onerror = () => reject(new Error('録画中にエンコードエラーが発生しました'));
        });

        setStatusText('動画を録画中...');
        // Use a timeslice (250ms) so Firefox flushes encoded chunks reliably
        recorder.start(250);

        const duration = Math.max(0.1, safePlan.duration);
        const targetFrameMs = 1000 / VIDEO_FPS;
        const startWallMs = performance.now();

        while (!isCancelled()) {
          const loopStartMs = performance.now();
          const elapsedSec = (loopStartMs - startWallMs) / 1000;
          const simTime = Math.min(duration, elapsedSec * playbackRate);

          setExportTime(simTime);
          setProgress(Math.min(99, Math.round((simTime / duration) * 100)));
          await waitForPaint();
          if (isCancelled()) break;

          const svgEl = getSvg();
          if (svgEl) {
            const img = await rasterizeSvgElement(svgEl, svgRenderSize, svgRenderSize);
            if (isCancelled()) break;
            const currentFrame = evaluateFrame(safePlan, simTime);
            composeVideoFrame(ctx, {
              plan: safePlan,
              frame: currentFrame,
              svgImage: img,
              currentTime: simTime,
              focusActorId,
              playbackRate,
            });
          }

          if (simTime >= duration) {
            break;
          }

          const frameElapsed = performance.now() - loopStartMs;
          if (frameElapsed < targetFrameMs) {
            await sleep(Math.max(1, Math.floor(targetFrameMs - frameElapsed)));
          }
        }

        if (isCancelled()) {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }

        // Hold final frame briefly so Firefox flushes the last encoded frame cleanly
        setStatusText('動画ファイルを生成中...');
        setProgress(100);
        await sleep(400);
        if (isCancelled()) {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }

        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        await stoppedPromise;

        if (isCancelled()) return;

        const actualType = recorder.mimeType || mimeChoice.mimeType || 'video/webm';
        const ext = actualType.includes('mp4') ? 'mp4' : mimeChoice.extension;
        const videoBlob = new Blob(chunks, { type: actualType });

        if (videoBlob.size === 0) {
          callbacksRef.current.onError('動画データの生成に失敗しました（空ファイル）');
          return;
        }

        const safeTitle =
          safePlan.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'ff14-strategy';
        const filename = `${safeTitle}.${ext}`;
        downloadBlobSafely(videoBlob, filename);
        callbacksRef.current.onComplete(filename);
      } catch (err) {
        if (!isCancelled()) {
          const msg = err instanceof Error ? err.message : '動画書き出しに失敗しました';
          callbacksRef.current.onError(msg);
        }
      } finally {
        if (stream) {
          stream.getTracks().forEach((t) => t.stop());
        }
        if (streamRef.current === stream) {
          streamRef.current = null;
        }
        if (recorderRef.current === recorder) {
          recorderRef.current = null;
        }
      }
    };

    void runExport();

    return () => {
      effectCancelled = true;
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [plan, focusActorId, playbackRate]);

  const handleCancelClick = () => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
    }
    onCancel();
  };

  return (
    <>
      {/* Offscreen ArenaCanvas rendered strictly in view mode & default viewport */}
      <div
        ref={svgContainerRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-9999px',
          top: 0,
          width: '892px',
          height: '892px',
          pointerEvents: 'none',
        }}
      >
        <ArenaCanvas
          plan={preparedPlan}
          frame={exportFrame}
          mode="view"
          focusActorId={focusActorId}
          showJobNames={showJobNames}
          showTrajectories={showTrajectories}
          selection={null}
          viewport={{ ...DEFAULT_VIEWPORT, rotation }}
          placementTool={null}
          onViewportChange={noop}
          onSelect={noop}
          onPlaceAnnotation={noop}
          onMoveActor={noop}
          onRotateActor={noop}
          onMoveMarker={noop}
          onUpdateMechanic={noop}
          onUpdateMechanics={noop}
          onUpdateAnnotation={noop}
        />
      </div>

      {/* Modal Overlay */}
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
        <div className="flex w-full max-w-md flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <Film className="h-4 w-4" />
              動画書き出し (WebM)
            </div>
            <button
              type="button"
              onClick={handleCancelClick}
              title="キャンセル"
              className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Live Recording Canvas Preview */}
          <div className="flex justify-center">
            <canvas
              ref={canvasRef}
              width={VIDEO_WIDTH}
              height={VIDEO_HEIGHT}
              className="aspect-square w-full max-w-[320px] rounded-lg border border-slate-700 bg-slate-950 shadow-inner"
            />
          </div>

          {/* Progress info */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                {statusText}
              </span>
              <span className="font-mono text-amber-300">
                {exportTime.toFixed(1)}s / {preparedPlan.duration.toFixed(1)}s ({progress}%)
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400 transition-all duration-100"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              書き出し中はタブを閉じたりバックグラウンドにせずお待ちください
              {Math.abs(playbackRate - 1) > 0.01 ? `（再生速度: ${playbackRate}x）` : ''}。
            </p>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCancelClick}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              キャンセル
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
