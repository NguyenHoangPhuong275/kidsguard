import { Component } from 'react';
import { ErrorBanner } from './ErrorBanner.jsx';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  handleRetry = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const banner = (
      <ErrorBanner
        message={this.props.message || 'Không thể tải nội dung trang. Vui lòng thử lại.'}
        onRetry={this.handleRetry}
        className={this.props.className || ''}
      />
    );

    if (this.props.fullScreen) {
      return <div className="kds-app-loading">{banner}</div>;
    }

    return banner;
  }
}
