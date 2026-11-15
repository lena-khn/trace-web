import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/app.css';

/** A display error shows a way out instead of a blank panel. */
class Crash extends Component<{ children: ReactNode }, { failed: boolean; reason: string }> {
  state = { failed: false, reason: '' };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, reason: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  componentDidCatch(error: unknown) {
    console.error('[trace] display error:', error instanceof Error ? error.message : String(error));
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="surface surface--panel">
        <div className="glow" aria-hidden="true" />
        <main className="content">
          <div className="hero">
            <h1 className="display">Something went wrong</h1>
            <p className="body">Trace couldn’t show this screen. Your data is safe.</p>
            <p className="note">{this.state.reason}</p>
          </div>
          <button type="button" className="button button--ghost button--block" onClick={() => location.reload()}>
            Reload
          </button>
        </main>
      </div>
    );
  }
}

export function mount(node: ReactNode): void {
  const el = document.getElementById('root');
  if (!el) throw new Error('Missing #root element');
  createRoot(el).render(
    <StrictMode>
      <Crash>{node}</Crash>
    </StrictMode>,
  );
}
