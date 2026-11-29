import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Непредвиденная ошибка интерфейса.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="auth-gate" role="alert">
          <div className="panel auth-panel">
            <h1>IRON &amp; SKY</h1>
            <div className="tag">ОШИБКА ПРИЛОЖЕНИЯ</div>
            <div className="auth-alert auth-alert-err">{this.state.message}</div>
            <button
              type="button"
              className="btn"
              onClick={() => window.location.reload()}
            >
              ПЕРЕЗАГРУЗИТЬ
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
