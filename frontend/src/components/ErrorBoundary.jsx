import { Component } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button, Card } from './ui.jsx';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error) {
    console.error('[EventFlow UI Error]', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="login-layout">
        <Card className="volunteer-state-card" style={{ maxWidth: 440, margin: 'auto', textAlign: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 12 }}>
            <span className="confirm-icon is-danger">
              <AlertTriangle size={24} aria-hidden="true" />
            </span>
            <h2>Something went wrong</h2>
            <p className="muted" style={{ fontSize: 14 }}>
              {this.state.message}
            </p>
            <Button
              type="button"
              icon={RefreshCw}
              onClick={() => window.location.reload()}
            >
              Reload application
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
