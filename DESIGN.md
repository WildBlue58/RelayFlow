# DESIGN.md — RelayFlow 视觉与交互设计系统

## 1. 主题氛围（Theme & Aesthetic Direction）
- **界面模式**：Operate Mode（高密度精密 AI 工程控制台）。
- **设计基准**：吸收 Linear 的结构克制、LangGraph Studio 的画布可读性与 Stripe/Swiss 纸面数据层次。界面服务于排障、审批与评测任务本身，不堆砌营销页霓虹渐变或无意义玻璃拟态。
- **质感关键词**：清晰边界、高对比纸面、精密仪器微动效、协议透明化。

## 2. 配色角色（Color Roles）
- **画布与底面**：`--bg: #F6F7F9`（主工作台微冷纸灰）、`--canvas-bg: #F9FAFB`（画布底色与 `#D8DEE8` 精密点阵）。
- **表面层级**：`--surface: #FFFFFF`（节点卡片、控件与主内容面）、`--surface-subtle: #F1F3F6`（侧栏、表头、次级面板）。
- **文字与墨色**：`--ink: #0F172A`（主正文，对比度 > 15:1）、`--ink-secondary: #475569`（次级说明，对比度 > 7:1）、`--muted: #64748B`（元数据与协议标签，对比度 >= 4.6:1）。
- **结构边线**：`--line: #E2E8F0`（统一 1px 清晰边界）、`--line-strong: #CBD5E1`（悬停与焦点边界）。
- **语义状态色**：
  - 主操作 / 运行中：`--accent: #2563EB` / `--accent-soft: #EFF6FF` / `--accent-border: #BFDBFE`
  - 成功 / 已验证：`--ok: #059669` / `--ok-soft: #ECFDF5` / `--ok-border: #A7F3D0`
  - 挂起审批 / 网关降级：`--warn: #D97706` / `--warn-soft: #FFFBEB` / `--warn-border: #FDE68A`
  - 失败 / MCP 越权拦截：`--danger: #DC2626` / `--danger-soft: #FEF2F2` / `--danger-border: #FECACA`

## 3. 排版规则（Typography）
- **自托管字体**：正文字体 `@fontsource-variable/inter` 回退系统中文无衬线；等宽字体 `@fontsource-variable/jetbrains-mono`。
- **固定 `rem` 阶梯（禁用 fluid clamp 标题）**：微标签 `0.6875rem (11px)`、辅助 `0.75rem (12px)`、正文/控件 `0.8125rem–0.875rem (13–14px)`、区块标题 `0.9375rem (15px)`、页面标题 `1.125rem (18px)`、KPI 数字 `1.5rem (24px)`。
- **数字与协议排版**：所有指标、Token、耗时、Run ID、版本号与 JSON 强制 `font-variant-numeric: tabular-nums` + 等宽字体。

## 4. 组件样式（Component Primitives · shadcn/ui 架构）
- 统一采用 `clsx` + `tailwind-merge` + `class-variance-authority` 构建位于 `src/components/ui/` 的基础原语：`Button`、`Badge`、`Card`、`Input`、`Textarea`。
- 所有交互组件完整覆盖 `default / hover / focus-visible / active / disabled / loading` 六态。
- 图标全站统一 `lucide-react`（1.75px 描边），禁止使用 emoji 充当功能图标。
- 按钮高度统一三档：`sm (28px)`、`md (34px)`、`lg (38px)`；卡片圆角 `12px`，输入/按钮圆角 `8px`，状态徽标胶囊圆角 `9999px`。

## 5. 布局原则（Layout & Information Hierarchy）
- **画布优先**：核心「工作流画布」页中，左侧控制与运行历史栏固定 `312px`，右侧主舞台占剩余全部宽度；顶部仅保留 `52px` 精简命令栏。
- **协议透明化**：画布下方集成可折叠的 `156px`「AG-UI 1.0 实时事件时间轴」面板，让每一步 `STEP_STARTED / TOOL_CALL / STATE_DELTA` 肉眼可见。
- **零嵌套卡片**：避免卡片套卡片；用 `1px` 分隔线和背景中性色阶区分内容区块。

## 6. 层次纵深与动效（Elevation & Motion）
- **纵深规则**：常规卡片仅用 `1px` 边框表达，不加模糊大阴影；仅顶部浮动状态胶囊、原生 `<dialog>` 审批模态框与 `<dialog popover="manual">` 检视抽屉使用带偏移的柔和阴影。
- **Motion 引擎（`motion/react`）**：
  - 顶部主导航激活态使用 `layoutId` 弹性滑块（`stiffness: 420, damping: 32`）。
  - 面板切入与 Eval 对比进度条使用 `180–240ms` exponential ease-out；尊重 `prefers-reduced-motion`。
  - 节点运行态仅在状态呼吸点与流动连线上表现动态，绝不做整页入场编排。

## 7. Do & Don't
- **Do**：用原语组件保持跨页一致；用双向进度条直呈 Baseline vs RelayFlow 消融差距；审批弹窗严格使用原生 `<dialog>` + `showModal()` 并聚焦安全按钮。
- **Don't**：禁止标题上方 kicker/eyebrow 装饰标签；禁止渐变文字；禁止在圆角框单侧画装饰性竖彩条；禁止把营销页特效（Aceternity/Magic UI）塞进操作后台。

## 8. 响应式与无障碍（Responsive & Modern Web Guidance）
- `< 1024px` 时工作台由左右双栏自动转为上下流式布局，保持画布最小高度 `460px`。
- Eval 明细表采用语义 `<table>` + Sticky 表头 + `@container (width < 640px)` 自动折叠为可读卡片行。
- HITL 弹窗使用 `dialog:modal` 与 `dialog::backdrop` 的 `overscroll-behavior: contain` 锁滚；状态通知使用 `role="region"` + `ariaNotify()` 降级 ARIA live region。

## 9. Agent 实现与审计提示
- 所有页面样式引用 `src/index.css` 中定义的 CSS 变量与 `src/components/ui/` 原语。
- 改完 UI 后必须执行 `pnpm build`、`impeccable detect` 与真实浏览器多页面截图肉眼复核。
