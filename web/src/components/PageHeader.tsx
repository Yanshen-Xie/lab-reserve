import type { ReactNode } from 'react';

/** 页面标题区：标题、一句说明、右侧操作 */
export default function PageHeader({ title, desc, extra }: { title: ReactNode; desc?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h2>{title}</h2>
        {desc && <div className="page-desc">{desc}</div>}
      </div>
      {extra && <div className="page-extra">{extra}</div>}
    </div>
  );
}
