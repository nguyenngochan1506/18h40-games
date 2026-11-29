import type { ReactNode } from 'react';
import './sidePanel.css';

export default function SidePanel({ className, label, open, children }: { className: string; label: string; open?: boolean; children: ReactNode }) {
  return <details className={`side-panel ${className}`} open={open}>
    <summary>{label}</summary>
    <div className="side-panel-body">{children}</div>
  </details>;
}
