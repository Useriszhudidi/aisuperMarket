export default function Home() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-6">
      <main className="w-full max-w-3xl rounded-3xl border border-zinc-200 bg-white p-10 shadow-sm sm:p-16">
        <p className="mb-4 text-sm font-medium text-blue-700">AI 超市 · 基础工程</p>
        <h1 className="text-4xl font-semibold tracking-tight text-zinc-950">项目已就绪</h1>
        <p className="mt-5 max-w-xl text-lg leading-8 text-zinc-600">
          第一阶段仅提供可运行的应用、数据库连接与健康检查。商品与交易功能将在后续阶段按顺序开发。
        </p>
      </main>
    </div>
  );
}
