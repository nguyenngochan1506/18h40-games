import { Component, lazy, Suspense, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { GameSettings } from '../../generated/protocol.ts';
import Board from './Board';
import type { GameBoardProps } from '../types';
import { selectBoardMode, supportsWebGL } from './firstPerson/viewMode';

const Board3D = lazy(() => import('./firstPerson/Board3D'));
const failure = 'Không tải được bàn 3D, đang dùng giao diện 2D';
export type BoardProps = ComponentProps<typeof Board>;

class FirstPersonBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function useBoardRenderer(settings: GameSettings) {
  const [mode, setMode] = useState<ReturnType<typeof selectBoardMode> | 'failed'>(() => selectBoardMode(settings, supportsWebGL));
  return { mode, onContextLost: () => setMode('failed') };
}

export default function BoardRenderer({ renderer, loading = <p role="status">Đang tải bàn chơi…</p>, tablePresence, publishTablePresence, ...props }: BoardProps & {
  renderer: ReturnType<typeof useBoardRenderer>;
  loading?: ReactNode;
} & Pick<GameBoardProps, 'tablePresence' | 'publishTablePresence'>) {
  if (renderer.mode === '3d') return <FirstPersonBoundary fallback={<Board {...props} notice={failure} />}>
    <Suspense fallback={loading}><Board3D {...props} tablePresence={tablePresence} publishTablePresence={publishTablePresence} onContextLost={renderer.onContextLost} /></Suspense>
  </FirstPersonBoundary>;
  return <Board {...props} notice={renderer.mode === 'failed' ? failure : renderer.mode === 'fallback' ? 'Máy bạn không hỗ trợ 3D, đang dùng giao diện 2D' : undefined} />;
}
