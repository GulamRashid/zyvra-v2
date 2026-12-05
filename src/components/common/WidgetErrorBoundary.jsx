import { Component } from 'react';
import { RefreshCw } from 'lucide-react';
import { reportReactError } from '../../lib/sentry';

export default class WidgetErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Widget/Section render error:', error, errorInfo);
    reportReactError(error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.silent) {
        return null;
      }
      return (
        <div className="w-full max-w-md mx-auto my-8 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Something went wrong
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This section encountered an unexpected error. Other parts of Zyvra are unaffected.
          </p>
          <button
            type="button"
            className="button button-outline min-h-[44px] inline-flex items-center gap-2 text-xs"
            onClick={() => this.setState({ hasError: false })}
          >
            <RefreshCw size={14} /> Try again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
