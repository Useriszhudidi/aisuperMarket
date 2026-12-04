import "server-only";
import type { Price, Product, Sku } from "./types";

const fixed = (cents: number, billing: string): Price => ({ mode: "fixed", cents, billing });
const quote = { mode: "quote" } as const;

const digitalSupport = "样例方案中，数字内容的退款条件以正式商品条款及适用规定为准。";
const serviceSupport = "样例方案中，验收、修改范围和退款条件通过正式报价确认。";
const accessSupport = "样例方案中，开通条件、使用限制和退款条件在正式商品条款中确认。";

const officePersonal: Sku = {
  id: "personal", name: "个人版", description: "1 位使用者，适合个人写作和文档整理。",
  price: fixed(3900, "月"), delivery: "独立账号使用权限，含文档摘要和会议纪要模板。",
  timing: "样例周期：确认条件后 1 个工作日内", limits: "限 1 个账号使用，按月预付，到期不自动续订。",
  support: accessSupport,
};

export const fixtures = [
  {
    slug: "document-assistant", name: "文档写作助手", category: "software",
    summary: "整理会议纪要、长文摘要与初稿，让日常写作更轻松。",
    description: "面向常用办公文档的写作工具。支持从已有文字提取要点，按模板整理会议纪要，并将结构化提纲扩写为初稿。",
    audience: "独立创作者、行政同事和需要统一文档格式的小型团队。",
    scenarios: ["writing", "office"], artwork: "documents", deliveryType: "授权激活",
    skus: [
      officePersonal,
      { ...officePersonal, id: "team", name: "团队版", description: "5 位使用者，含团队共享模板。",
        price: fixed(16900, "月"), delivery: "5 个独立席位，附共享模板与管理员使用指南。",
        limits: "限 5 个席位，按月预付，到期不自动续订。" },
    ],
  },
  {
    slug: "video-toolkit", name: "短视频创作套件", category: "assets",
    summary: "从分镜到字幕，用现成模板搭好一条制作流程。",
    description: "将短内容生产常用的选题、分镜、拍摄清单和字幕校对整合成一组可编辑模板。",
    audience: "短视频创作者、电商内容运营和小型制作团队。",
    scenarios: ["video", "marketing", "design"], artwork: "video", deliveryType: "数字资料",
    skus: [{ id: "standard", name: "标准资料包", description: "含可编辑分镜和字幕校对模板。",
      price: fixed(5900, "套"), delivery: "分镜、拍摄清单、字幕校对表及使用指南。",
      timing: "样例周期：确认条件后 1 个工作日内", limits: "单团队内部使用，素材使用范围以正式授权为准。", support: digitalSupport }],
  },
  {
    slug: "service-workflow", name: "客服工单工作流", category: "agents",
    summary: "把咨询分类、工单分配和进度提醒连成一条流程。",
    description: "一套可复用的工单流程配置，通过标签与优先级规则，将进入队列的咨询分派到指定小组。",
    audience: "中小企业客服、电商售后与内部支持团队。",
    scenarios: ["automation", "office", "marketing"], artwork: "nodes", deliveryType: "数字资料",
    skus: [{ id: "standard", name: "标准模板包", description: "适合已有工单工具的单一业务团队。",
      price: fixed(12900, "套"), delivery: "可编辑配置模板、字段映射表、测试清单。",
      timing: "样例周期：确认条件后 1 个工作日内", limits: "接入前需确认现有工具支持字段映射和触发器。", support: digitalSupport },
    { id: "setup", name: "配置辅导", description: "按现有工单系统和团队分工评估接入范围。",
      price: quote, delivery: "范围确认后提供配置清单和联调方案。",
      timing: "按接入范围评估", limits: "以报价中约定的工具、触发器和工作范围为准。", support: serviceSupport }],
  },
  {
    slug: "gpu-session", name: "GPU 推理算力包", category: "compute",
    summary: "用于模型验证和小批量推理，按额度购买。",
    description: "面向短周期推理验证的预付额度方案。为可量化的小批量推理任务预留使用预算。",
    audience: "开发者、AI 产品团队和有批任务验证需求的研究团队。",
    scenarios: ["development"], artwork: "compute", deliveryType: "额度开通",
    skus: [{ id: "starter", name: "10 小时额度包", description: "用于小批量推理和性能验证。",
      price: fixed(19900, "包"), delivery: "10 小时推理额度及环境说明。",
      timing: "样例周期：环境确认后 2 个工作日内", limits: "机型、区域及额度有效期以正式商品条款为准。", support: accessSupport }],
  },
  {
    slug: "text-model-api", name: "文本推理 API 额度包", category: "models",
    summary: "面向文本分类、摘要和结构化提取的调用额度。",
    description: "提供按包采购的文本推理调用额度，适用于可提前估算用量的单个项目。",
    audience: "搭建文本处理或智能办公功能的个人开发者和团队。",
    scenarios: ["development", "writing"], artwork: "compute", deliveryType: "额度开通",
    skus: [{ id: "starter", name: "入门额度包", description: "适合小批次文本验证。",
      price: fixed(8900, "包"), delivery: "额度开通说明和调用指南。",
      timing: "样例周期：确认条件后 2 个工作日内", limits: "可用模型、额度及并发限制以正式商品条款为准。", support: accessSupport }],
  },
  {
    slug: "product-video-service", name: "电商展示短片制作", category: "media",
    summary: "按商品卖点和素材要求制作展示短片。",
    description: "根据客户提供的产品素材和发布平台需求，评估脚本、画面、字幕与成片的制作范围。",
    audience: "有新品介绍或商品详情页视频需求的品牌与商家。",
    scenarios: ["video", "marketing", "design"], artwork: "video", deliveryType: "人工服务",
    skus: [{ id: "custom", name: "按项目制作", description: "按时长、修改轮次和素材条件报价。",
      price: quote, delivery: "协商交付规格，包含成片及约定的源文件。",
      timing: "按脚本与素材范围评估", limits: "客户提供的素材需具备项目所需使用权。", support: serviceSupport }],
  },
  {
    slug: "enterprise-knowledge", name: "企业知识库实施", category: "services",
    summary: "梳理资料范围与访问权限，评估内部知识库接入。",
    description: "针对现有资料与权限模型，确定检索范围、更新机制、验收方式和部署环境。",
    audience: "拥有分散文档与内部问答需求的企业团队。",
    scenarios: ["automation", "office"], artwork: "nodes", deliveryType: "定制项目",
    skus: [{ id: "custom", name: "知识库实施方案", description: "按资料规模、部署方式和对接系统评估。",
      price: quote, delivery: "范围说明、部署与验收方案及约定文档。",
      timing: "按项目范围评估", limits: "数据访问与处理要求需在实施前确认。", support: serviceSupport }],
  },
  {
    slug: "office-workshop", name: "AI 办公实践课", category: "learning",
    summary: "用会议、文档与表格练习串起办公场景。",
    description: "通过录播与配套练习，学习将常用 AI 功能应用于会议纪要、报告整理和表格阅读。",
    audience: "初次将 AI 应用于日常办公的个人及团队成员。",
    scenarios: ["office", "writing"], artwork: "documents", deliveryType: "数字资料",
    skus: [{ id: "standard", name: "录播课程套装", description: "含练习材料和课后检查表。",
      price: fixed(9900, "套"), delivery: "录播内容、示例文件、练习及检查表。",
      timing: "样例周期：确认条件后 1 个工作日内", limits: "个人学习使用，访问周期以正式商品条款为准。", support: digitalSupport }],
  },
  {
    slug: "edge-compute-kit", name: "边缘推理开发套件", category: "hardware",
    summary: "面向本地推理试验的设备选型与配套方案。",
    description: "按预计模型规模、接口、功耗和部署环境评估开发板及配套设备。",
    audience: "原型研发、教学实验和现场部署评估团队。",
    scenarios: ["development", "automation"], artwork: "compute", deliveryType: "实物交付",
    skus: [{ id: "custom", name: "配置选型", description: "根据模型和现场条件确定配置。",
      price: quote, delivery: "按确认清单交付设备及配套资料。",
      timing: "按选型与供货条件评估", limits: "兼容、质保、随附配件以正式清单为准。", support: serviceSupport }],
  },
] as const satisfies readonly Product[];
