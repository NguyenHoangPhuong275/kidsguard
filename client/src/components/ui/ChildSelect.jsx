import { ChildMenu } from './ChildMenu.jsx';

export function ChildSelect({
  id,
  ariaLabel,
  className = '',
  childrenList = [],
  value,
  onChange,
  emptyLabel = 'Tất cả hồ sơ trẻ',
  required = false,
  disabled = false,
}) {
  return (
    <ChildMenu
      id={id}
      ariaLabel={ariaLabel}
      className={`kds-child-menu--full ${className}`.trim()}
      childrenList={childrenList}
      value={value}
      onChange={onChange}
      placeholder={emptyLabel}
      emptyLabel={emptyLabel}
      allowEmpty={!required}
      align="left"
      disabled={disabled}
    />
  );
}
