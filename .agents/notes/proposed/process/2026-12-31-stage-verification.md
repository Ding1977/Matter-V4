# Agent Note: 每期真机验证

Status: proposed

## Problem

分期验收原来只写「可验收的 Done」，实际验证靠门禁与单测。门禁绿不等于产品可用：远程契约、视图切换、决策拍板、bot 派单这些只有真机跑起来才能确认。

## Decision

每个阶段结束做一次真机验证：步骤与证据要求写在 cookbook 的阶段真机验证里，证据归档到 `default-workspace/verification/<期>/`，判定只认可观察的事实（输出、状态变化、截图、录屏）。未通过项登记为待办，不带红项进入下一期。

## Alternatives considered

| 备选 | 放弃理由 |
|---|---|
| 只靠门禁与单测 | 门禁绿不代表远程、界面与真实执行体可用 |
| 每期写一份独立验证报告 | 步骤会与 cookbook 重复；结论写回同一页更易查 |
| 证据进 git | 截图与录屏体积大，放 `default-workspace/` |

## Consequences

- product-plan 的分期表增加「真机验证」列，指向 cookbook。
- 前端改动需要录屏 GIF（`record-browser-gif`）。
- M2a 的验证需要两个进程或两台机器，成本最高。
