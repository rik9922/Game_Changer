export interface TabItem {
  id: string;
  label: string;
  count?: number;
}

export interface TabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}

/** Tab strip matching Project Detail horizontal tabs (13:327). */
export function Tabs({ items, activeId, onChange, ariaLabel = 'Section views' }: TabsProps) {
  return (
    <div className="cip-tabs" role="tablist" aria-label={ariaLabel}>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`cip-tab ${active ? 'cip-tab-active' : ''}`.trim()}
            onClick={() => onChange(item.id)}
          >
            <span>{item.label}</span>
            {item.count !== undefined && <span className="cip-tab-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
