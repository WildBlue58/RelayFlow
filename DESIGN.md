# DESIGN.md — RelayFlow 视觉与交互规范

> 界面模式：**Operate Mode（精密工程工作台）**。借鉴高对比纸面编辑排版与精密仪器克制美学，不引入营销页炫光、玻璃拟态或装饰性渐变。

## 1. 色彩系统（Restrained Precision Palette）
- `--bg`: `#F7F7F5`（主工作区暖灰纸面）
- `--surface`: `#FFFFFF`（卡片、节点、表格与主内容面）
- `--surface-subtle`: `#F1F2F0`（侧栏、工具栏、表头第二中性层）
- `--ink`: `#11161D`（正文主墨色，对比度 > 14:1）
- `--ink-secondary`: `#475262`（次级说明，对比度 > 7:1）
- `--muted`: `#697586`（元信息与辅助标签，对比度 >= 4.6:1）
- `--line`: `#DFE3E8`（统一 1px 结构边界，替代糊阴影）
- `--line-soft`: `#ECEFF3`（行内分隔线）
- `--accent`: `#2553EB`（主操作、选中态、运行中指示）
- `--accent-soft`: `#EEF3FF`（主操作轻底色）
- `--ok`: `#0F7B5F` / `--ok-soft`: `#ECF8F3`（通过、已恢复、健康）
- `--warn`: `#B45309` / `--warn-soft`: `#FEF7EC`（等待人工审批、降级触发）
- `--danger`: `#C22E2E` / `--danger-soft`: `#FEF2F2`（失败、越权拦截、熔断）

## 2. 排版与数据对齐
- 正文与控件：统一清晰无衬线字体栈（`"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`），固定 `rem` 阶梯（`0.75rem / 0.8125rem / 0.875rem / 1rem / 1.25rem`）。
- 仅在 ID、JSON 载荷、协议事件名、耗时与 Token 指标使用等宽字体（`"JetBrains Mono", ui-monospace, Consolas, monospace`）并启用 `font-variant-numeric: tabular-nums`。
- 禁止：标题上方 kicker/eyebrow 标签、渐变文字、emoji 充当图标、装饰性单侧彩条圆角框。

## 3. 控件与原生 Web 平台约束（Modern Web Guidance）
- 图标统一使用 `lucide-react`（1.75px 描边）。
- 高度只用 1px 清晰边框表达（仅顶层模态框与浮层使用柔和偏移阴影）。
- **HITL 审批弹窗**：原生 `<dialog>` + `showModal()`，配 `dialog:modal` 与 `dialog::backdrop` 的 `overscroll-behavior: contain`，安全操作（拒绝/取消）加 `autofocus`。
- **节点 Trace / Time-Travel 抽屉**：非阻塞 `<dialog popover="manual">`，保持画布可点选操作，内含显式关闭按钮。
- **Eval 消融表**：语义 `<table>`/`<thead>`/`<tbody>`/`<th>` + `tabindex="0" role="region"` + Sticky 表头 + `@container (width < 600px)` 卡片堆叠。
- **通知区域**：`popover="manual"` + `role="region" aria-label="Notifications"` + `ariaNotify()` 降级 ARIA live region，模态框开启时抑制后台通知。
