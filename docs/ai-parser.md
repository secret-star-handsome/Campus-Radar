# 任务 2.2 · AI 通知解析模块

**负责人**：刘小彤 2026337641086（B）
**交付物**：`lib/ai-parser.ts`（+ 解析样例、测试）
**依赖**：1.2 协议 v0.2、1.3 Prompt v1.3.1、1.5 `lib/deepseek.ts`
**实测**：`tests/ai-parser.test.ts` **41/41** 通过（含 **18 份**样例回归 + 1 个 inputOnly 用例）

---

## 一、这个模块做什么

一句话：**把"调模型"和"信任模型"分开**。

`POST /api/parse-notice`（2.1）拿到用户提交的通知后，交给本模块：

```
通知原文 + publishDate + ai 配置
        ↓
  1.3 的 Prompt 拼装（含凭据闸门）
        ↓
  DeepSeek JSON Output（经 1.5 的封装）
        ↓
  aiNoticeParseSchema 结构校验（A 的 1.2 协议）
        ↓
  ★ 归一化：语义规则强制 + 可疑数据修正
        ↓
  ParseNoticeData（Notice + Task[]）+ meta.warnings
```

`★` 那一步是本模块的核心价值。

---

## 二、为什么不能只做 JSON.parse

模型输出**能通过 Zod，不代表它没撒谎**。`aiNoticeParseSchema` 只校验形状：

- `deadlineDate: "2027-03-15"` 完全合法 —— 但原文根本没这个日期
- `evidence: ["请于9月30日前提交"]` 合法 —— 但原文写的是「9月30日18:00」
- `category: "scholarship"` 合法 —— 但它是自由字符串，不在词表里
- `priority: "high"` 合法 —— 但按规则该是 medium

如果原样透传，前端会把编造的日期渲染成待办，用户按错的时间准备材料。**这正是 1.3 反复强调的"编造日期"落地到代码的地方。**

所以归一化采取的策略是：**宁可修掉，也不把可疑数据交给用户**，并且每次都记 `warnings`，保证"修了什么"可追溯。

---

## 三、归一化的具体规则

| # | 检查 | 处理 | warning |
|---|---|---|---|
| 1 | `noticeTitle` 为空 | 用正文首句概括 | 记录 |
| 2 | `category` 不在闭集 | 归入「其他」 | 记录 |
| 3 | `generalInformation` 缺合法前缀 | 补「其他：」而非丢弃 | 记录 |
| 4 | `evidence` 在原文找不到（改写/编造） | **剔除该条** | 记录 |
| 5 | 所有 evidence 都被剔除 | 日期不被采信 | 记录 |
| 6 | `deadlineDate` 格式非法 | 置 `null` | 记录 |
| 7 | `deadlineDate` 不是真实日历日（如 `2026-02-30`） | 置 `null` | 记录 |
| 8 | 依据含模糊表达（另行通知/近期）却给具体日期 | 置 `null` | 记录 |
| 9 | `deadlineDate` 在 evidence 中无依据 | 置 `null` | 记录 |
| 10 | `deadlineTime` 格式非法 | 置 `null` | 记录 |
| 11 | 有 `deadlineTime` 但无 `deadlineDate` | 清空时刻 | 记录 |
| 12 | `priority` 与确定性规则不符 | **按规则重算** | 记录 |
| 13 | 输出中出现疑似凭据 | 标记 | 记录 |

### 两个刻意的设计选择

**（1）日期能否采信，只看 evidence，不看整篇原文。**

如果允许"原文任意位置出现该日期就算有依据"，就会放过最典型的错误：**把通知里别的事情的日期挪用过来**。比如通知里「报名截止10月1日」和「答辩11月20日」，模型把答辩日期填给报名任务，两句话都在原文里，但 evidence 只引了报名那句 —— 这种必须拦。

**（2）priority 不信任模型，一律按规则重算。**

1.3 已经把优先级定义成确定性规则（D ≤ 7 → high，8–30 → medium，>30 → low，叠加"逾期不再受理"等只升不降修正）。既然是确定性的，就没理由让模型"感觉"。重算完如果与模型不同，记一条 warning —— 这既是修正，也是对模型表现的观测。

---

## 四、BYOK 安全

三条链路，Key 都不会进 Prompt 或返回值：

1. **Prompt 层**：`buildNoticeParseUserMessage` 内置 `assertNoCredentials`，命中即抛 `PromptCredentialError`，**请求根本发不出去**。
2. **透传层**：`ai` 配置只作为 `requestDeepSeekJson` 的参数，不参与消息拼装。
3. **输出层**：归一化结果只包含协议字段，且额外扫描一次凭据，发现时记 warning（纵深防御）。

测试明确断言：`JSON.stringify(result)` 不含 `apiKey`，也不含 `sk-` 形态字符串。

---

## 五、接口

```ts
export async function parseNoticeWithAi(
  input: { content: string; publishDate: DateOnly | null; ai: AiProviderConfig },
  options?: { complete?: CompletionFn },   // 测试可注入 mock
): Promise<AiParseResult>
```

返回：

```ts
type AiParseResult = {
  data: ParseNoticeData;   // notice + targetAudience + generalInformation + uncertainFields + tasks
  meta: {
    promptVersion: string;
    model: string;
    usage: DeepSeekUsage | null;
    finishReason: string | null;
    warnings: string[];    // 归一化做过的修正，建议 2.1 落日志、前端可提示
  };
};
```

### 为什么 `complete` 可注入

A 在 `lib/deepseek.ts` 里把 Base URL 固定成 `api.deepseek.com`（防 SSRF，合理）。但这也意味着**测试没法指向本地 mock**，只能打真实网络。

所以本模块把模型调用做成可注入参数：生产用默认实现，测试传 mock。这样既不破坏 A 的安全约束，也不让测试依赖网络和真实 Key。

---

## 六、错误处理：与 2.1 的分工

本模块**不做 HTTP 状态码映射**，只抛类型化错误，由 2.1 决定怎么返回。

| 抛出 | 来源 | 建议映射 |
|---|---|---|
| `PromptCredentialError` | 原文含凭据 | `INVALID_REQUEST` 400 |
| `DeepSeekError("CONFIG_MISSING")` | 未填 Key | `AI_CONFIG_MISSING` 400 |
| `DeepSeekError("PROVIDER_UNSUPPORTED")` | 非 deepseek | `AI_PROVIDER_UNSUPPORTED` 400 |
| `DeepSeekError("AUTH_FAILED")` | Key 无效 | `AI_AUTH_FAILED` 401 |
| `DeepSeekError("RATE_LIMITED")` | 限流 | `AI_RATE_LIMITED` 429 |
| `DeepSeekError("EMPTY_RESPONSE")` | 模型返回空 | `EMPTY_MODEL_OUTPUT` 502 |
| `DeepSeekError("INVALID_JSON")` | 非 JSON | `MODEL_OUTPUT_INVALID` 502 |
| `DeepSeekError("SCHEMA_MISMATCH")` | 结构不符 | `MODEL_OUTPUT_INVALID` 502 |
| `DeepSeekError("OUTPUT_TRUNCATED")` | 被截断 | `MODEL_OUTPUT_TRUNCATED` 502 |

---

## 七、测试

`tests/ai-parser.test.ts`，共 **41 项**，分八段：

| 段 | 覆盖 |
|---|---|
| 一、样例回归 | 18 份 `data/samples/*.json` 逐项校验（与 Python 校验器独立实现） |
| 二～六、归一化 | 分类/标题/前缀/日期/证据/priority/时刻/凭据 |
| 七、端到端 | 7 项：成功、非法 JSON、结构不符、401、截断、空返回、凭据拦截 |
| 八、BYOK 场景 | 5 项：缺 Key、错误 Key、非 deepseek、正常 Key、结果不含 Key |

### 2026-12-18：SANG-11 复查修复

A 在隔离副本上核验后指出 **1 个阻塞问题** + 4 条建议，已全部处理：

| 项 | 问题 | 处理 |
|---|---|---|
| **阻塞 1** | `taskId` 用 `t${n}`，不同通知都得到 `t1`；前端按 `task.id` 全局匹配，操作一条会误伤另一条 | 改用 `crypto.randomUUID()`；补 2 条回归断言（跨通知不冲突 + UUID 形态） |
| 建议 1 | 凭据兜底只记 warning，data 仍原样带出凭据 | 新增 `redactCredentialText()`，输出含凭据时脱敏所有字段 + 补测试 |
| 建议 2 | `VAGUE_TOKENS` 少了「国庆前」 | 四处词表（parser / 两个测试 / validate.py）补齐 |
| 建议 3 | route 与 `parseNoticeWithAi` 两套调用、参数不一致 | route 统一走 `parseNoticeWithAi`；`parseNoticeWithAi` 补 `temperature: 0.2 / maxTokens: 8000` 默认值 |
| 建议 4 | 归一化置空日期后只留 warnings，没补 `uncertainFields` | 置 null 时同步写入原因 + 补测试 |

### 运行

```bash
node --conditions=react-server --import tsx tests/ai-parser.test.ts
```

也可经 npm 脚本（见 `package.json`）：

```bash
npm run test:ai     # ai-prompt.test.ts + ai-parser.test.ts
npm test            # test:byok + test:parse + test:ai
```

> **注意**：`npm run test:ai` 是本交付建议新增的脚本。若尚未合入
> `package.json`，请直接用上面的 `node --import tsx ...` 命令运行。

### 测试暴露的两个真问题

**第一个是代码缺陷。** `GENERAL_INFO_PREFIXES` 只存前缀词（`"地点"`），不含冒号。归一化最初写的是 `text.startsWith(p)`，导致「地点在行政楼302」这种**缺冒号**的条目被误判为合规。

有意思的是 Python 校验器那边的 `PREFIXES` 是带冒号的（`"地点："`），所以它一直是对的 —— 两条独立实现互相补漏，这正是当初写两份的价值。

**第二个是测试构造错误。** 「D≤7 天应判 high」最初失败，查下来是我给 `deadlineDate` 改成 `2026-09-15`，但 evidence 仍是原来的 9月30日那句，于是 evidence 被正确剔除 → 日期无依据 → 置 null → 按"无日期无强制措辞"判 low。

**这一条其实证明了校验是对的**：它拒绝了一个 evidence 与日期不匹配的输入。要测 priority 本身，得把 evidence 也换成匹配的。

---

## 八、已知局限

1. **归一化是"保守修正"，不是"质量提升"**。它能让错误的日期不会流到用户面前，但**不能把模型没提取到的东西补出来**。漏提取（该有 3 个任务只给了 1 个）本模块无法修复，只能靠 2.3 用 `EXPECTED_MIN_ITEMS` 这类断言在回归里发现。
2. **evidence 逐字匹配的前提是原文干净**。若前端传进来的通知带全角/半角混排、或用户手打改动，合法 evidence 可能被误剔除。当前策略是"宁严勿松"。
3. **priority 阈值（7/30 天）是经验值**，真实使用中可能需按通知类型调整。
4. **未处理超长通知的分段**。2.1 的请求 Zod 已限制 20000 字，但长通知的单次解析质量仍未验证。
5. **`warnings` 目前只进 `meta`**，是否展示给用户、怎么展示，是 2.5（C）的产品决策。
