import React from 'react';
import { EvaluatedFrame } from '../engine/interpolate';

interface CastBarOverlayProps {
  frame: EvaluatedFrame;
  hasLeftToolbar?: boolean;
}

export const CastBarOverlay: React.FC<CastBarOverlayProps> = ({
  frame,
  hasLeftToolbar = false,
}) => {
  if (frame.activeCasts.length === 0) return null;

  return (
    <div
      className={`pointer-events-none absolute top-2 right-[8.75rem] z-10 flex flex-col gap-1 lg:top-3 lg:right-auto lg:left-1/2 lg:w-full lg:max-w-md lg:-translate-x-1/2 lg:gap-1.5 lg:px-4 ${
        hasLeftToolbar ? 'left-12' : 'left-2'
      }`}
    >
      {frame.activeCasts.map((cast) => (
        <div
          key={cast.id}
          className="overflow-hidden rounded-lg border border-amber-500/40 bg-slate-950/90 px-2.5 py-1 shadow-lg shadow-black/50 backdrop-blur-sm lg:px-3 lg:py-1.5"
        >
          <div className="mb-1 flex items-center justify-between gap-2 text-[11px] lg:text-xs">
            <span className="min-w-0 truncate font-bold tracking-wide text-amber-200">
              <span className="mr-1 text-[10px] font-medium text-purple-300 lg:mr-1.5">
                [{cast.actorName}]
              </span>
              {cast.castName}
            </span>
            <span className="shrink-0 font-mono text-[10px] font-semibold text-amber-300 lg:text-[11px]">
              {cast.remainingSec.toFixed(1)}s
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800 lg:h-2">
            <div
              className={`h-full rounded-full transition-none ${
                cast.color ? '' : 'bg-gradient-to-r from-amber-500 via-orange-400 to-yellow-200'
              }`}
              style={{
                width: `${Math.min(100, cast.progress * 100)}%`,
                backgroundColor: cast.color || undefined,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};
