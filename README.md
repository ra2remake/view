# 跨平台表现库

引用模拟端公开接口和 `@ra2remake/client` 网络适配器，不依赖内容包或浏览器。`apps/seat.ts` 将玩家编号绑定到 `query / subscribe / send`。调用方必须提供获授权席位的适配器。回放定位后需重新订阅。

- `apps/online.ts` 维护在线用户、房间席位、准备确认、观战、聊天和录像查询状态，按服务器支持的 MOD 和地图构造开局方案。
- `apps/render` 实现等距投影、视锥裁剪、动画、运动插值、迷雾、地形和纹理。`textures.ts` 定义后端协议，`software.ts` 在普通像素数组上实现软件光栅绘制。
- `apps/scene.ts` 将出生区清理和可用对象类型应用到场景装饰。`apps/bridge.ts` 描述场景、音效与媒体索引。
- `apps/profile.ts` 负责选项默认值、校验和序列化，注入读取函数和 MOD 目录工厂。`apps/archive.ts` 提供资料存储协议和内存实现。`apps/library.ts` 用于资料库单位分类、武器和关联子武器查询。
- `mods/language.ts`、`messages.ts`、`labels.ts` 提供三语翻译与显示名称。

```js
import { seatView } from '@ra2remake/view/apps/seat.js'
import { surface } from '@ra2remake/view/apps/render/software.js'
const player = seatView(port, 1)
const rows = player.query().rows
const pixels = surface(1280, 720)
```

非浏览器项目自行接入显示设备、纹理解码、控件、输入、声卡及存储。网页的 Canvas、GPU 加速与资料库预览控件保留在 Web 适配器中。`lib` 只启用 ES2023，避免误用 DOM。

## 本地导入

`apps/import/resources.ts` 的 `importResources` 接受内存数据源、文件名目录、MIX 读取器与校验函数，逐项回调。`apps/import/transfer.ts` 的 `planImport` 筛选安装目录，`transfer` 组装可选的传输清单。`apps/import/maps.ts` 的 `importMap(bytes, hash, {atlas, overlays}, options)` 返回索引项、纯逻辑和表现数据。`map-events.ts` 与 `map-rules.ts` 解释受支持的游戏规则。输入与输出均无需 DOM 或文件系统。宿主实现示例见工作区的 `importer`。

## 构建与迁移

包名 `@ra2remake/view`。声明的运行和类型依赖包括 `@ra2remake/engine`、`@ra2remake/client`。使用 Node.js 22.15 以上版本和 npm。多库工作区先在根目录执行 `npm ci` 和 `npm run build`。单独迁移时保留源码层级，将内部依赖按包名放入目标 npm workspace，先构建依赖，再在本库运行 `npm run build`。`dist` 提供 ESM，导入路径使用 `.js`。

本库有独立的 Git 历史，默认禁止 npm 发布。迁移时核对依赖版本和本地资源，发布前检查授权及 `npm pack --dry-run` 清单。

`mods/catalog.ts` 维护已知 MOD 的内容标识与 npm 包名，供宿主标注未安装项目。`apps/profile.ts` 合并宿主发现的包和个人导入的包，恢复偏好时过滤不可用项。文件系统和 npm 搜索由宿主负责。
