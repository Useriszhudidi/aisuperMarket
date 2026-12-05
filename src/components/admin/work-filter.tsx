import { TextLink } from "@/components/market/ui";
import { workFilter, workLabels } from "@/lib/operations";

type Filter = { work?: unknown; scope?: unknown };

export function WorkInputs({ filters }: { filters: Filter }) {
  const { work, scope } = workFilter(filters);
  return <>{work && <input type="hidden" name="work" value={work} />}
    {scope && <input type="hidden" name="scope" value={scope} />}</>;
}

export function WorkNotice({ filters, path }: { filters: Filter; path: string }) {
  const { work, scope } = workFilter(filters);
  if (!work && !scope) return null;
  return <div className="order-actions">
    {work && <span className="admin-state" data-state="ACTIVE">{workLabels[work]}</span>}
    {scope === "DEMO" && process.env.NODE_ENV !== "production" && <span className="admin-state" data-state="PAUSED">开发演示</span>}
    <TextLink href={path}>清除运营筛选</TextLink>
  </div>;
}
