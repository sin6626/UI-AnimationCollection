# 项目协作约定

- 使用中文沟通；Git 提交采用 Conventional Commits，描述用中文。
- 禁止批量删除文件或目录。删除时一次只指定一个明确的文件路径；临时文件和临时工作树放在项目内。
- 前端按设计稿 1:1 还原。需要图片或切图不足时向用户索取，不用 CSS 或 SVG 臆造设计素材。
- 后端接口文档缺少必要的参数定义时，先向用户确认细节；接口响应拦截器应记录请求与响应信息。
- 当前 GPT 账号由 Plate 提供，GitHub 操作使用本机 `gh` 和 `sin6626` 账号；仅在 GPT 登录为 `sin6626` 时使用 Codex 的 GitHub 插件，插件不可用时使用本机 `gh`。
- 上下文压缩时检查并更新此文件。

## AI 实验室 FIM 补全

- AI 实验室与 `/ui/coplit-fim` 收藏详情共用 `apps/web/app/components/SinUI/CoplitFIM.vue` 工作台；Monaco 组件在 `ClientOnly` 内通过 `LazySinUIMonacoEditor` 加载，不静态引入服务端渲染。收藏元数据维护 `apps/web/content/zh/ui/coplit-fim.yml` 与 `apps/web/content/en/ui/coplit-fim.yml`，预览图为 `apps/web/public/CoplitFIM.png`。
- 编辑器按语言保存独立 Monaco 文本模型和视图状态；首次打开为空白，切回恢复内容、光标、滚动与撤销历史。模型切换时取消旧补全请求，卸载时释放所有模型。
- TypeScript 使用 Monaco 自带 tsWorker 检查语法与类型；Python/Go 使用 `@lezer/python`/`@lezer/go` 在浏览器内解析语法并设置错误标记，不执行代码；Python/Go 暂不提供变量类型、导入包等语义诊断，纯文本不做诊断。
- Monaco 的补全实现位于 `apps/web/app/components/SinUI/MonacoEditor.client.vue`：450ms 防抖，独立取消请求，通过模型版本和光标快照排除过期建议；支持 Tab 接受、Esc 拒绝、中文输入法与缩进替换。
- 同源接口为 Nuxt 的 `apps/web/server/api/completion.post.ts`，调用 DeepSeek `/beta/completions`；不使用 `apps/server`，模型沿用 Demo 的 `deepseek-flash`。前端必须传入 `language`（typescript/python/go/plaintext）；服务端为代码语言添加文件名与语言提示到 prompt，纯文本保持原样。提示不写入编辑器，也不能将已经存在的其他语言代码自动转换。
- API Key 由页面内存通过 Authorization 请求头传递，不持久化、不写入日志；接口日志中的 Key 必须脱敏。
- `patches/monaco-editor@0.57.0.patch` 修复 Monaco 的局部取消异常并关闭有初始化问题的首次编辑预览引导。升级 Monaco 时必须复查补丁并运行浏览器回归。
- 校验：`pnpm typecheck`、`git diff --check`、`node --test apps/web/scripts/fim.test.ts apps/web/scripts/codeSyntax.test.ts`。浏览器回归：运行开发服务后执行 `node apps/web/scripts/fim.browser.mjs`，可通过 `PLAYWRIGHT_MODULE` 指定已有 Playwright 的 `index.mjs` 路径，通过 `TEST_BASE_URL` 指定服务地址，通过 `TEST_PAGE_PATH` 指定页面路径，默认 `/AiLaboratory`，收藏详情使用 `/ui/coplit-fim`。
- 模拟接口的浏览器回归不代表真实 DeepSeek 调用成功；未提供真实 Key 时不得声称真实补全已验证。

## 首屏流体背景与进入过渡

- 首屏保留现有名片、天气和导航布局。`Shouping/FluidBackground.client.vue` 通过 `ClientOnly` 在应用层加载，只在首屏或进入过渡期间保留一个 WebGL Canvas。
- `utils/landingFluid/fluid.ts` 与 `shaders.ts` 移植自 SelectedWork 的 GPU 流体求解器和背景 GLSL，保留 Simplex/FBM、速度和染料场、Bloom 与 Vignette。调色值使用线性颜色，不引入作品截图、粒子或音频逻辑。
- `useEnter.ts` 的共享状态为 `idle/leaving/loading/entering` 与背景进度。点击时并行预取目标页面与所需默认布局。首屏内容模糊淡出，等待 Nuxt `page:finish`、导航完成及真实目标 DOM 替换后，再让目标布局分组入场。DOM 就绪由稳定内容容器的 MutationObserver 判断，必须确认旧首屏断开连接、目标路由匹配且目标 main 已连接，下一帧复核后才收集动画元素；取消、失败及超时清理观察器与待执行帧。背景持续到入场完成；取消和失败回到 idle。双开门及 Canvas 截图不再使用。
- 默认布局将 Header、左右侧栏、页面内容和 Footer 分为互不嵌套的入场组。从首屏进入首页时，在异步数据读取前快照全局过渡状态，跳过首页独立 Motion 和逐字入场；直接访问保留原效果并为 GSAP 设置局部作用域及卸载回收。目标内容动画装好后才解除隐藏，流体与内容在同次动画中重叠交接。
- 背景在隐藏标签页停止计算，减少动态效果时只绘制静态帧，WebGL 初始化或上下文失败回到原纯色。卸载必须释放渲染循环、监听器、模拟纹理、材质及后期处理。
- 浏览器检查必须分别覆盖全新浏览器首次进入、返回首屏后再次进入，并在 entering 期间检查动画目标是连接中的新页面 DOM、标题和列表逐渐可见且与背景重叠。还包括首屏静置和鼠标扰动、Visit 与站内入口、慢加载和取消导航、返回首屏、移动端、英文路由、减少动态效果和 WebGL 降级。一次只运行一个必要服务和一个独立 headless Chromium，检查后回收本次启动的进程。
- 执行 `node apps/web/scripts/landing.browser.mjs`，通过 `PLAYWRIGHT_MODULE` 复用已有 Playwright、`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定独立 Chromium、`TEST_BASE_URL` 指定已有开发服务。截图和结果写入 `.playwright-cli/landing-fluid`。慢加载检查拦截开发服务的页面模块，排除 Nuxt 的 `macro` 元数据请求。
