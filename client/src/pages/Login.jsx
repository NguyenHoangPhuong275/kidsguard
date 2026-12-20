import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LoginPreview } from '../components/auth/LoginPreview.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { GoogleLogo, Icon } from '../components/ui/Icon.jsx';
import { useOnlineStatus } from '../hooks/useOnlineStatus.js';
import '../styles/components/button.css';
import '../styles/pages/login.css';

const AUTH_ERROR_MESSAGES = {
  oauth_denied: 'Đăng nhập Google đã bị hủy hoặc từ chối. Vui lòng thử lại.',
  access_denied: 'Đăng nhập Google đã bị hủy hoặc từ chối. Vui lòng thử lại.',
  oauth_failed: 'Không thể xác thực tài khoản Google lúc này. Vui lòng thử lại.',
  oauth_state_invalid: 'Phiên xác thực đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.',
  oauth_invalid: 'Yêu cầu đăng nhập không hợp lệ. Vui lòng đăng nhập lại.',
  oauth_config: 'Hệ thống đăng nhập Google chưa sẵn sàng. Vui lòng thử lại sau.',
  session_expired: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
};

export function Login() {
  const [searchParams] = useSearchParams();
  const isOnline = useOnlineStatus();
  const errorKey = searchParams.get('error');
  const errorMsg = errorKey
    ? AUTH_ERROR_MESSAGES[errorKey] || 'Đăng nhập không thành công. Vui lòng thử lại.'
    : '';

  useEffect(() => {
    document.title = 'Đăng nhập — KidsGuard';
  }, []);

  return (
    <>
      {!isOnline && (
        <div className="kds-offline-banner" role="alert">
          <Icon name="alert-triangle" size={16} />
          <span>Không có kết nối mạng. Kiểm tra Wi-Fi hoặc dữ liệu di động để đăng nhập.</span>
        </div>
      )}
      <main className="kds-login">
        <section className="kds-login__showcase" aria-label="Giới thiệu KidsGuard">
          <div className="kds-login__showcase-inner">
            <div className="kds-login__brand-bar">
              <BrandMark size={34} />
              <div>
                <div className="kds-login__brand-name">KidsGuard</div>
                <div className="kds-login__brand-tag">GIÁM SÁT THIẾT BỊ GIA ĐÌNH</div>
              </div>
            </div>

            <div className="kds-login__center">
              <div className="kds-login__hero">
                <p className="kds-login__headline">
                  Kiểm soát thời gian thiết bị rõ ràng cho cả gia đình.
                </p>
                <p className="kds-login__lead">
                  Theo dõi thời lượng màn hình, ứng dụng nổi bật và cảnh báo vượt ngưỡng theo từng trẻ.
                </p>
              </div>

              <LoginPreview />
            </div>

            <div className="kds-login__footnote-chips">
              <span className="kds-login__chip">
                <Icon name="shield-check" size={14} />
                <span>Tách biệt dữ liệu mẫu</span>
              </span>
              <span className="kds-login__chip">
                <Icon name="lock" size={14} />
                <span>Không lưu mật khẩu</span>
              </span>
            </div>
          </div>
        </section>

        <section className="kds-login__auth">
          <div className="kds-login__card">
            <div className="kds-login__card-head">
              <div className="kds-login__mobile-brand">
                <BrandMark size={34} />
              </div>
              <span className="kds-login__kicker">DÀNH CHO PHỤ HUYNH</span>
              <h1 className="kds-login__title">Đăng nhập KidsGuard</h1>
              <p className="kds-login__subtitle">
                Theo dõi thời gian sử dụng thiết bị và ứng dụng của trẻ mỗi ngày.
              </p>
            </div>

            {errorMsg && (
              <div className="kds-banner kds-banner--warn" role="alert">
                <span className="kds-banner__lead">
                  <Icon name="alert-triangle" size={16} />
                  <span>{errorMsg}</span>
                </span>
              </div>
            )}

            <a href="/api/auth/google" className="kds-btn kds-btn--google kds-login__cta">
              <GoogleLogo size={18} />
              <span>Đăng nhập với Google</span>
            </a>

            <ul className="kds-login__notes">
              <li>
                <span className="kds-login__note-badge" aria-hidden="true">
                  <Icon name="lock" size={14} />
                </span>
                <span>Chỉ đọc tên, email và ảnh đại diện Google; không lưu mật khẩu.</span>
              </li>
              <li>
                <span className="kds-login__note-badge" aria-hidden="true">
                  <Icon name="shield" size={14} />
                </span>
                <span>Không đọc Gmail, lịch sử tìm kiếm hay YouTube cá nhân.</span>
              </li>
              <li>
                <span className="kds-login__note-badge" aria-hidden="true">
                  <Icon name="smartphone" size={14} />
                </span>
                <span>Dùng dữ liệu mẫu trước khi ghép thiết bị Android.</span>
              </li>
            </ul>
          </div>
        </section>
      </main>
    </>
  );
}
