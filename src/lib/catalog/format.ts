const yuan = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

export function formatYuan(cents: number) {
  return yuan.format(cents / 100);
}
