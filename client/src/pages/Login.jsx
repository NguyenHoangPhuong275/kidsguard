import { useSearchParams } from 'react-router-dom';
import { LoginPreview } from '../components/auth/LoginPreview.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { GoogleLogo, Icon } from '../components/ui/Icon.jsx';
import '../styles/components/button.css';
import '../styles/pages/login.css';

const OAUTH_ERROR_MESSAGES = {
  oauth_denied: 'Đăng nhập Google đã bị hủy hoặc từ chối. Vui lòng thử lại.',
};

export function Login() {
  const [searchParams] = useSearchParams();
  const errorKey = searchParams.get('error');
  const errorMsg = errorKey ? OAUTH_ERROR_MESSAGES[errorKey] || 'Đăng nhập thất bại.' : '';

  return (
    <main className="kds-login">
      <section className="kds-login__showcase" aria-label="Giới thiệu KidsGuard">
        <div className="kds-login__showcase-inner">
          <div className="kds-login__brand-bar">
            <BrandMark size={32} />
            <div>
              <div className="kds-login__brand-name">KidsGuard</div>
              <div className="kds-login__brand-tag kds-mono">GIÁM SÁT THIẾT BỊ GIA ĐÌNH</div>
            </div>
          </div>

          <div className="kds-login__center">
            <div className="kds-login__hero">
              <h2 className="kds-login__headline">
                Kiểm soát thời gian thiết bị rõ ràng cho cả gia đình.
              </h2>
              <p className="kds-login__lead">
                Theo dõi thời lượng màn hình theo ngày, nhóm ứng dụng nổi bật và cảnh báo vượt
                ngưỡng trên một bảng điều khiển thống nhất.
              </p>
            </div>

            <LoginPreview />
          </div>

          <p className="kds-login__footnote">
            MVP Phase 1 · Tách riêng dữ liệu Demo · OAuth chỉ đọc hồ sơ cơ bản
          </p>
        </div>
      </section>

      <section className="kds-login__auth">
        <div className="kds-login__card">
          <div className="kds-login__card-head">
            <div className="kds-login__mobile-brand">
              <BrandMark size={32} />
            </div>
            <span className="kds-login__kicker kds-mono">DÀNH CHO PHỤ HUYNH</span>
            <h1 className="kds-login__title">KidsGuard</h1>
            <p className="kds-login__subtitle">
              Theo dõi thời gian sử dụng thiết bị và ứng dụng của trẻ.
            </p>
          </div>

          {errorMsg && (
            <div className="kds-banner kds-banner--warn" role="alert">
              <span className="kds-banner__lead">
                <Icon name="alert-triangle" size={16} />
                {errorMsg}
              </span>
            </div>
          )}

          <p className="kds-login__desc">
            Đăng nhập bằng tài khoản Google của phụ huynh để quản lý hồ sơ trẻ, xem biểu đồ thời
            gian theo ngày và thiết lập quy tắc cảnh báo.
          </p>

          <a href="/api/auth/google" className="kds-btn kds-btn--google kds-login__cta">
            <GoogleLogo size={18} />
            <span>Đăng nhập với Google</span>
          </a>

          <ul className="kds-login__notes">
            <li>
              <Icon name="lock" size={14} className="kds-login__note-icon" />
              <span>Chỉ yêu cầu thông tin cơ bản (openid, email, profile); không lưu mật khẩu Google.</span>
            </li>
            <li>
              <Icon name="info" size={14} className="kds-login__note-icon" />
              <span>Không phải sản phẩm chính thức của Google và không đọc Gmail, Search hay YouTube cá nhân.</span>
            </li>
            <li>
              <Icon name="smartphone" size={14} className="kds-login__note-icon" />
              <span>Bản MVP sử dụng dữ liệu mẫu (demo) để kiểm thử trước khi ghép Android agent ở Phase 2.</span>
            </li>
          </ul>
        </div>
      </section>
    </main>
  );
}
