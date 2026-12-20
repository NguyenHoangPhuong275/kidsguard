import { Link } from 'react-router-dom';
import { Badge } from '../ui/Badge.jsx';
import { Icon } from '../ui/Icon.jsx';

export function RealGuidedSetupCard({ showDemoLink = true, className = '' }) {
  return (
    <section className={`kds-card kds-overview__setup ${className}`.trim()}>
      <div className="kds-overview__setup-top">
        <span className="kds-overview__setup-badge" aria-hidden="true">
          <Icon name="user-plus" size={18} />
        </span>
        <div className="kds-overview__setup-heading">
          <div className="kds-overview__hero-title-wrap">
            <h2 className="kds-overview__sheet-title">Hồ sơ trẻ thật</h2>
            <Badge tone="accent">Sẵn sàng</Badge>
          </div>
          <p className="kds-overview__setup-desc">
            Theo dõi độc lập, không cộng trộn với dữ liệu mẫu.
          </p>
        </div>
      </div>

      <div className="kds-overview__setup-points">
        <div className="kds-overview__setup-point">
          <Icon name="shield-check" size={15} />
          <span>Quy tắc giới hạn ngày &amp; cảnh báo ứng dụng riêng từng trẻ</span>
        </div>
        <div className="kds-overview__setup-point">
          <Icon name="smartphone" size={15} />
          <span>Sẵn sàng đồng bộ dữ liệu thiết bị Android của gia đình</span>
        </div>
      </div>

      <div className="kds-overview__setup-actions">
        <Link to="/children" className="kds-btn kds-btn--primary">
          <Icon name="plus" size={15} />
          <span>Thêm hồ sơ trẻ</span>
        </Link>
        {showDemoLink && (
          <Link to="/settings" className="kds-btn kds-btn--ghost">
            <span>Quản lý dữ liệu mẫu</span>
          </Link>
        )}
      </div>
    </section>
  );
}
