# nacos-mcp

[Model Context Protocol](https://modelcontextprotocol.io) 服务器，把 **Nacos** 的配置中心与服务发现接给 AI 客户端（Claude Code、Cursor、CodeBuddy、VS Code 等）。

一个进程可同时接入**多个 Nacos 实例**，支持鉴权开启与免鉴权的实例。

## 特性

- **多实例** —— `NACOS_<名称>_*` 一组环境变量配一个实例，工具用 `instance` 参数路由
- **自动登录** —— 配置了账号密码后自动换取 `accessToken` 并缓存，失效时自动重登一次；免鉴权实例无需配账号
- **为 AI 设计** —— 列表返回精简字段而不是整份 JSON；配置列表不返回正文（避免大段内容挤爆上下文），正文用 `nacos_get_config`
- **两级权限** —— 默认只读（只注册只读工具）；`MCP_ALLOW_WRITE=true` 进入可写（管理员）模式，注册全部写工具并自动允许所有操作
- **纯环境变量配置** —— 无需配置文件，密码里的 `@`、`|`、`;` 都能正常使用

## 环境要求

- Node.js >= 18.17
- Nacos 2.x（使用稳定的 v1 HTTP API，兼容 2.3.x / 2.4.x）

## 安装

```bash
npx -y @yuanwangshijie/nacos-mcp        # 免安装
npm i -g @yuanwangshijie/nacos-mcp      # 或全局安装
```

从源码运行（在仓库目录内）：

```bash
npm install               # 自动 build
node dist/index.js doctor
```

## 快速开始

**第一步**，在 MCP 客户端的配置里填入 Nacos 地址和账号：

```json
{
  "mcpServers": {
    "nacos": {
      "command": "npx",
      "args": ["-y", "@yuanwangshijie/nacos-mcp"],
      "env": {
        "NACOS_TEST_URL": "http://your-nacos:8848/nacos",
        "NACOS_TEST_USERNAME": "nacos",
        "NACOS_TEST_PASSWORD": "your-password",
        "NACOS_TEST_NAMESPACE": "public",
        "NACOS_TEST_GROUP": "DEFAULT_GROUP"
      }
    }
  }
}
```

**第二步**，先跑自检确认链路通畅（不用等客户端报错）：

```bash
NACOS_TEST_URL=http://your-nacos:8848/nacos \
NACOS_TEST_USERNAME=nacos \
NACOS_TEST_PASSWORD=your-password \
npx -y @yuanwangshijie/nacos-mcp doctor
```

依次验证：版本 → 登录 → 命名空间 → 配置总数 → 服务总数。

**第三步**，在对话里让 AI 调用 `nacos_list_servers`，能返回结果就接通了。

## 配置

全部走环境变量，一个实例一组变量，中间那段就是实例名：

```json
"env": {
  "NACOS_TEST_URL": "http://your-nacos:8848/nacos",
  "NACOS_TEST_USERNAME": "nacos",
  "NACOS_TEST_PASSWORD": "密码",
  "NACOS_TEST_NAMESPACE": "",
  "NACOS_TEST_GROUP": "DEFAULT_GROUP",

  "NACOS_DEV_URL": "http://another-nacos:8848/nacos",
  "NACOS_DEV_NAMESPACE": "dev",
  "NACOS_DEV_GROUP": "DEFAULT_GROUP",

  "MCP_ALLOW_WRITE": "false"
}
```

| 变量 | 必填 | 说明 |
|---|---|---|
| `NACOS_<名称>_URL` | 是 | Nacos 控制台根地址，**包含 context path**，如 `http://host:8848/nacos` |
| `NACOS_<名称>_USERNAME` / `_PASSWORD` | 否 | 鉴权账号；免鉴权实例（`auth_enabled=false`）两者都不设 |
| `NACOS_<名称>_NAMESPACE` | 否 | 该实例默认命名空间，省略或 `public` 表示 public |
| `NACOS_<名称>_GROUP` | 否 | 该实例默认分组，默认 `DEFAULT_GROUP` |

名称规则：

- 任意字符串，如 `TEST`、`prod`、`nacos_1`，会出现在实例名里（`test`）
- 变量名大小写都能读（Linux 上也一样），实例名统一小写
- 纯数字会自动规范成 `nacos1`，避免实例名变成 `1`

单实例简写：`NACOS_URL` + `NACOS_USERNAME` + `NACOS_PASSWORD` + `NACOS_NAMESPACE` + `NACOS_GROUP`。

### 其他开关

| 变量 | 默认 | 说明 |
|---|---|---|
| `MCP_ALLOW_WRITE` | `false` | 是否注册写工具 |
| `MCP_TIMEOUT_MS` | `20000` | 单次请求超时 |
| `MCP_MAX_LIST_ITEMS` | `50` | 列表默认返回条数 |

## 多实例怎么用

所有工具的 `instance` 参数：

| 写法 | 场景 |
|---|---|
| `test` | 指定实例（最明确，多实例时必填） |
| 省略 | 只配置了一个实例时自动选中 |

不确定有哪些实例时先调 `nacos_list_servers`。

## 工具清单

只读（默认全部可用）：

| 工具 | 用途 |
|---|---|
| `nacos_list_servers` | 列出已配置的 Nacos 实例与默认 namespace/group |
| `nacos_list_namespaces` | 命名空间列表与配置数量 |
| `nacos_list_configs` | 分页/搜索配置，返回元数据（不含正文） |
| `nacos_get_config` | 获取配置全文 |
| `nacos_list_config_history` | 配置变更历史列表（返回 nid） |
| `nacos_get_config_history_detail` | 指定历史版本的内容 |
| `nacos_list_services` | 服务列表（实例数 / 健康实例数） |
| `nacos_get_service` | 服务详情（元数据、集群、选择器） |
| `nacos_list_service_instances` | 服务实例列表（IP、端口、健康、权重、元数据） |

写操作（`MCP_ALLOW_WRITE=true` 才注册，可写模式自动允许）：

| 工具 | 用途 |
|---|---|
| `nacos_publish_config` | 发布/覆盖配置：先读取原配置，校验 JSON/YAML/XML 格式并生成 diff；默认使用 CAS 检测并发修改，可用 `force=true` 强制覆盖 |
| `nacos_delete_config` | 删除配置（不可回滚）；默认删除前复检并发修改，可用 `force=true` 跳过复检 |

## 安全提示

MCP 拿到的是你 Nacos 账号的权限。所以：

- 给 MCP 单独建只读账号，不要共用 admin
- 写操作默认不注册；确需开启时配 `MCP_ALLOW_WRITE=true`（管理员级别，所有写操作自动允许），请提醒使用者该模式下 AI 可直接覆盖或删除配置
- `nacos_get_config` 返回的是配置原文，可能包含数据库密码、密钥等敏感信息，注意对话上下文泄露

## 实现要点

- 全部走 Nacos v1 HTTP API（`/v1/cs/*` 配置、`/v1/ns/*` 服务发现、`/v1/console/*` 命名空间），已实测兼容 2.3.2 与 2.4.2
- 鉴权：`POST /v1/auth/login`（form: `username`、`password`）换取 `accessToken`，后续以 query 参数 `accessToken=...` 携带；`tokenTtl` 秒数到期前自动重登
- public 命名空间在 v1 API 中用空串表示；工具层接受 `public` 并自动转成空串
- 配置列表接口本身会返回 `content`，工具层裁剪为 `contentLength`，正文仅在 `nacos_get_config` 返回

## 常见问题

| 现象 | 原因与处理 |
|---|---|
| `缺少配置` | 一个 `NACOS_<名称>_URL` 都没设 |
| `凭据不完整` | 只填了 `_USERNAME` 或 `_PASSWORD` 其中之一 |
| `Nacos 认证失败 (HTTP 403)` | 账号密码错误，或实例开启鉴权但没配账号 |
| `资源不存在 (HTTP 404)` | dataId / group / namespace 不对，先跑 `nacos_list_configs` 或 `nacos_get_config` |
| 发布后立即读到旧内容 | Nacos 集群节点间/本地缓存存在短暂延迟，稍等重试 |
| 客户端里工具列表为空 | 检查 `command` / `args` 是否可执行，`npx` 首次运行需要联网 |

## License

MIT
