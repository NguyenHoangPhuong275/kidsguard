import '../../styles/components/child-switcher.css';
import { ChildSelect } from '../ui/ChildSelect.jsx';

export function ChildSwitcher({ childrenList = [], selectedId = '', onSelect }) {
  if (!childrenList.length) return null;

  return (
    <div className="kds-switcher">
      <label htmlFor="kds-child-switcher" className="kds-sr-only">
        Chọn nhanh hồ sơ trẻ
      </label>
      <ChildSelect
        id="kds-child-switcher"
        className="kds-switcher__select"
        childrenList={childrenList}
        value={selectedId}
        emptyLabel="Chuyển nhanh hồ sơ trẻ..."
        onChange={(val) => {
          if (val) onSelect(val);
        }}
      />
    </div>
  );
}
