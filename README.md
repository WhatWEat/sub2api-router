# sub2api-router

给已有的 [Sub2API v0.2.29](https://github.com/Wei-Shaw/sub2api/tree/v0.2.29) 加上两个独立的 Plus 账号池、一个共享的 Pro 备用池和一个人民币成本看板。仓库包含后端补丁、增量 Go 文件、PostgreSQL 路由策略和独立运行的 Payback 服务。

**缓存命中需要实测。** 在同一组、同一 Key、同一原始会话中，补丁让符合条件的 Plus OAuth 请求在切换账号后沿用会话标识和缓存键。上游仍决定能否命中缓存，过期、上下文压缩、模型或工具定义变化都可能导致未命中。不要将高命中率解读为保证零损耗。

## Payback 看板

在分组消耗图上悬停或点按柱子，可以查看该时段 A、C 各自的金额和占比。账号列表把 5h 和 7d 分成两行，先显示距离重置还有多久，再显示已用比例。下图均使用虚构的账号和账目。

![Payback 回本概览、分组消耗和额度重置倒计时](docs/images/overview.png)

| 点击账号的「明细」查看回本进度和重置时间 | 点击分组查看预计负载与高负载下的额度缺口 |
| --- | --- |
| ![账号明细](docs/images/account.png) | ![分组消耗预测](docs/images/forecast.png) |

## 适用范围

- 适合自己管理的单租户实例。只给同一信任边界内、有使用授权的账号启用。不要把不同客户或不同数据权限的账号放进同一个池。请确认上游允许相关用法。
- 路由仅对指定的管理员用户及两个指定的来源组生效。不同来源组、不同下游 API Key 和不同原始会话分别计算标识。不要把两个客户端任务强制设成同一个 Session ID。
- 看板沿用同域 Sub2API 登录状态，服务端每次向原站校验身份、角色和状态。仅配置中的管理员可查账或写入成本。该管理员能看到实例中全部 Plus 账号的名称、状态和历史，包括软删除记录。回本与损耗只统计该用户两个来源组内、有会话标识且模型匹配的 `/v1/responses` 请求。
- 适配官方本地目录版 Docker Compose，服务名为 `sub2api` 和 `postgres`，网络名为 `sub2api-network`。示例使用 PostgreSQL 18、Redis、Docker Compose v2、Bash、Python 3.9+、curl、GNU tar、sha256sum 和 patch。应用版本、数据库表结构或登录方式不一致时，先在测试环境验证。

## 从已有实例接入

### 1. 检查账号池

先备份数据库、Compose 配置和 Nginx 站点配置。在 Sub2API 后台创建或选用三个独立、已启用的 OpenAI 专属组。建议使用相同的模型权限和计价策略。为目标管理员授权这三个组，该管理员的两把业务 Key 分别绑定 A、C。

| 组 | 示例 ID | 放哪些账号 |
| --- | ---: | --- |
| Plus-A | 201 | 第一批 Plus OAuth |
| Plus-C | 202 | 第二批 Plus OAuth |
| Pro | 203 | 备用 OAuth 或 API Key，组名必须为 `Pro` |

三个组的成员不能重叠。同一上游账号即使重复导入也只应调度一次。不要让备用账号同时被其他业务组消耗。安装脚本不会替你创建分组、移动账号、修改 Key 上限、启用暂停账号或重置额度。原来给 A、C 设置的消费上限在使用 Pro 时仍生效。

### 2. 准备参数

```bash
git clone https://github.com/WhatWEat/sub2api-router.git
cd sub2api-router
export SUB2API_DIR=/srv/sub2api
# 若主文件名不是 docker-compose.yml，设置 SUB2API_FILE 指向实际文件。
cp config.example.json config.json
```

编辑 `config.json`。示例中的域名、编号、模型和估值都需要核对。使用数据库里的数字 ID，**不要填 API Key 字符串、OAuth Token 或管理员密码**。

| 参数 | 含义 |
| --- | --- |
| `origin` | 浏览器访问的 HTTPS 源，例如 `https://api.example.com`，末尾不加斜杠 |
| `owner` | 主管理员的数字用户 ID |
| `group_a`、`group_c`、`group_pro` | 三个组的数字 ID，互不相同 |
| `model` | 回本与损耗统计的模型名称，精确匹配 |
| `enable_peak` | 是否允许额度耗尽后切到 Pro。关闭时同组会话处理仍生效 |
| `sticky_seconds` | 账号粘性有效期，默认 21600 秒，活跃请求续期。与上游缓存寿命分开计算 |
| `five_hour_usd`、`week_usd` | 单号用完一个 5h、7d 窗口分别相当于多少 API 记账美元 |
| `return_usd`、`hold_seconds` | 回切所需的组内可用估值和连续稳定时长，默认 35 美元、300 秒 |
| `usd_per_cny` | 每投入 ¥1 需要多少美元有效用量才能回本，可输入小数 |
| `uncached_per_million`、`cached_per_million` | 在单条用量记录无法推算单价时使用的输入和缓存读取单价，单位为美元/百万 Token |
| `idle_weight` | 间隔超过 30 分钟的切换损耗折算系数，范围 0 到 1。示例 0.48 只是假设 |

### 3. 构建和检查

```bash
./scripts/build prepare
./scripts/configure.py
./scripts/compose config --services
./scripts/build image
./scripts/compose build payback
```

构建脚本下载固定版本源码，核对 SHA-256 后应用 `router/sub2api.patch`，再复制 `router/overlay`。镜像标签为 `sub2api-router:0.2.29`。构建目录位于 `.work/`。Go 依赖代理可以用 `GOPROXY` 和 `GOSUMDB` 设置。小内存主机可以在另一台同架构机器上构建并用 `docker save`、`docker load` 转移镜像。

配置程序在 `.runtime/` 中生成随机会话种子、独立的数据库密码、容器环境文件和本机 SQL。再次执行会沿用已生成的秘密值。备份该目录并限制访问，避免在日志中输出完整的 `docker compose config`。部署到另一台新实例时重新生成。

### 4. 安装数据库对象并上线

确保原站的 PostgreSQL 已启动，原 Compose 数据库用户有建角色和 schema 权限。仅在专用数据库部署一次。脚本使用现有 Postgres 容器内的数据库环境变量，校验管理员、分组和成员后，以一个事务创建 `local_peak`、`payback` 和受限的 `payback_reader` 角色。安装失败会回滚事务。已存在同名且来源不明的角色或 schema 时，先人工检查。

```bash
./scripts/install-db
./scripts/compose up -d --no-deps --wait sub2api payback
./scripts/compose ps
curl -fsS http://127.0.0.1:18086/health
```

切换镜像会重建应用容器，请选空闲时段。此后用 `./scripts/compose` 管理这套部署。它组合原主文件和本仓库的 `compose.router.yaml`。如果已有其他 override 文件，先整合现有配置再使用。需要修改数值参数时先改 `config.json`，再执行安装和上线命令。更换用户或分组编号需要单独迁移。

把 [payback/location.conf](payback/location.conf) 的两个 location 块加入原站 HTTPS server，放在通用转发规则旁边。确认 `nginx -t` 通过后再重载。登录 Sub2API 后访问同域的 `/payback/`。默认只在宿主机回环地址监听 18086；容器化 Nginx 需按自己的网络调整地址。

### 从旧版看板升级

已按本仓库部署的实例需保留原有 `config.json` 与 `.runtime/`。先备份并确认配置与当前路由策略一致。更新代码后执行以下命令，安装分组统计所需的数据库函数并单独重建 Payback。安装脚本也会按配置同步路由策略。

```bash
./scripts/install-db
./scripts/compose build payback
./scripts/compose up -d --no-deps --wait payback
```

## 调度和缓存

1. 先按原来的 Key 做鉴权和计费。A、C 的用量状态单独维护。选号和后台每 15 秒都会检查额度快照。
2. 当前组全部有效候选都明确耗尽 5h 或 7d 额度时，新请求改走 Pro。单个账号拥堵、临时错误或没有额度快照本身不触发切换。暂停和已删除账号不算可用容量。
3. 每个可用账号取 `min(5h 剩余比例 × five_hour_usd, 7d 剩余比例 × week_usd)`，然后汇总。余额达到门槛并持续指定时长后回切。观察期间跌破门槛会重新计时。Pro 无可用账号而 Plus 已有可用账号时允许提前返回。
4. 切换只影响后续选号，保留已绑定的 `previous_response_id` 归属，不强制迁移进行中的流或 WebSocket。Pro 使用独立的粘性绑定，OAuth 账号走上游账号级标识，备用 API Key 的 Responses 标识另行隔离。返回 Plus 时复用原来组内的派生逻辑。
5. 在标准指纹模式的 Plus OAuth `/v1/responses` 请求中，稳定的字段为出站 `session_id`、`client_metadata.session_id` 和 `prompt_cache_key`。凭据、设备、线程、`conversation_id` 和响应归属保留各自隔离。没有原始会话字段或客户端主动换 Key 时，不保证连续性。

## 看板口径

- **额度重置** 以 Sub2API 最近记录的上游 5h、7d 重置时间为准。悬停倒计时或打开明细可查北京时间。快照里的重置时间已过时显示「待更新」，没有时间记录时显示「暂无时间」。
- **分组消耗** 按该管理员发起请求时的 A、C 分组汇总所有模型，默认包含 Pro 接管的用量。勾选「仅 Plus」可排除其他账号。移动账号不会改变过去的分组统计。
- **消耗预测** 按近 1、3、5 小时的平均速度分别赋予 30%、40%、30% 权重。高负载取这三个时段和近 30 分钟中的最高均速。每组按一个持续运行的任务模拟未来 12 小时，考虑额度重置、限流和单个有效 Key 的余额。预测仅供参考。
- **缓存命中率** 按 Token 加权。当前模型的总输入取数据库未缓存输入加缓存读取。若模型使用独立缓存写入计费，需扩展查询后再比较。
- **切号损耗** 是估算值。对同一把 Key、同一会话切入 Plus 的第一条请求，优先用下一条同号且命中率超过 50% 的请求作参考，否则参考上一条。预期复用量不超过前一次输入加输出。复用缺口乘以未缓存与缓存读取的价差及倍率，最低为零，最高为该条记账额；长间隔再乘以折算系数。显示零只表示没有测到额外开销。
- **有效用量** 等于总记账减去切号损耗。再除以 `usd_per_cny` 得到人民币等价回收。单号回本率等于等价回收除以原始成本与分摊成本之和。举例，原投入 ¥8、分摊 ¥1、换算参数为 10 时，需要 $90 有效用量。
- **已删除账号** 仅转摊尚未回收的正差额，均摊给全部未删除的独立 Plus 身份。重复导入的身份合并核算。全局回本率只统计已录入成本的账号，分摊不重复加入总投入。保留账号记录和历史日志；物理删除后无法还原。
- **编辑与追加** 支持单价、总价均摊、仅均摊新增金额，以及合并已有成本后重算。金额以分存储，余分按编号分配。看板每 30 秒刷新，支持按账号筛选和导出 CSV。

## 验证、备份和回退

```bash
node payback/tests.mjs
./tests/db.sh
./tests/http.sh
./scripts/build test
```

数据库和 HTTP 测试使用临时 Docker 容器及虚构数据。Go 测试使用模拟上游，覆盖组内换号、组间隔离、备用账号、返回 Plus、六小时粘性及异常降级。真实效果请比较自己的长对话在切换前、首条、下一条的输入和缓存量，同时检查是否压缩。

可选的界面测试在 Chromium 中使用本地模拟数据，覆盖桌面和手机宽度。要重新生成上面的三张截图，运行测试时设置 `UPDATE_SCREENSHOTS=1`。

```bash
npm install --prefix .work/browser playwright
.work/browser/node_modules/.bin/playwright install chromium
NODE_PATH="$PWD/.work/browser/node_modules" node tests/ui.cjs
```

日常备份需包含原站数据、`payback.cost_history`、`local_peak.policy`、`local_peak.events` 和本机秘密值。只停止削峰时把 `enable_peak` 设为 false 再按上文重新部署。完全回退时先停看板，移除 Nginx 的两个 location，然后在原站目录用原始 Compose 文件及确认过的官方镜像重建应用。保留数据库和成本流水。

```bash
./scripts/compose stop payback
cd "$SUB2API_DIR"
docker compose -f "${SUB2API_FILE:-docker-compose.yml}" up -d --no-deps --force-recreate --wait sub2api
```

升级前在新版本上重新适配补丁并跑测试。官方版本、表结构、登录接口或代理规则变化都可能影响兼容性。

## 来源

上游 [Wei-Shaw/sub2api](https://github.com/Wei-Shaw/sub2api/tree/v0.2.29) 的修改以补丁形式提供。随附上游 [LGPL v3](LICENSE) 和 [GPL v3](COPYING) 文本。此仓库不包含运行中的数据库、用户配置或已编译发行镜像。
