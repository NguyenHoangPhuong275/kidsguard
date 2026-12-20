export { preloadRoute } from '../../routes/loaders.js';

export const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', headerTitle: 'Tổng quan', icon: 'layout-grid', end: true },
  { to: '/children', label: 'Hồ sơ trẻ', headerTitle: 'Hồ sơ trẻ', icon: 'users' },
  { to: '/rules', label: 'Quy tắc', headerTitle: 'Quy tắc cảnh báo', icon: 'shield-check' },
  { to: '/alerts', label: 'Cảnh báo', headerTitle: 'Cảnh báo', icon: 'bell' },
  { to: '/settings', label: 'Cài đặt', headerTitle: 'Cài đặt', icon: 'settings' },
];
