import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';

export function ErrorBanner({ message, onRetry, actions = null, className = '' }) {
  if (!message) return null;

  const retryButton = onRetry ? (
    <Button variant="ghost" size="compact" onClick={onRetry}>
      Thử lại
    </Button>
  ) : null;

  return (
    <div className={`kds-banner kds-banner--error ${className}`.trim()} role="alert">
      <span className="kds-banner__lead">
        <Icon name="alert-octagon" size={16} />
        {message}
      </span>
      {actions ? (
        <div className="kds-page-header__actions">
          {retryButton}
          {actions}
        </div>
      ) : (
        retryButton
      )}
    </div>
  );
}
