import { preloadRoute } from '../../routes/loaders.js';
import '../../styles/components/child-switcher.css';
import { ChildMenu } from '../ui/ChildMenu.jsx';

export function ChildSwitcher({ childrenList = [], selectedId = '', onSelect }) {
  if (!childrenList.length) return null;

  const preloadChildDetail = () => preloadRoute('/children/:id');

  return (
    <div
      className="kds-switcher"
      onMouseEnter={preloadChildDetail}
      onFocus={preloadChildDetail}
      onClick={preloadChildDetail}
    >
      <ChildMenu
        id="kds-child-switcher"
        className="kds-switcher__menu"
        childrenList={childrenList}
        value={selectedId}
        placeholder="Chọn trẻ"
        ariaLabel="Chọn hồ sơ trẻ"
        align="right"
        compact
        onChange={(val) => {
          if (val) onSelect(val);
        }}
      />
    </div>
  );
}
