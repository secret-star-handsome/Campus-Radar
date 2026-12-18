#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
校园雷达 · 校验器自检（任务 1.3）

目的：证明 validate.py 不是「怎么都放行」。
做法：拿一份合法样例，逐项注入典型违规，确认每一类违规都被抓到。

用法：
    python tools/selftest.py
"""

from __future__ import annotations

import copy
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import validate as V  # noqa: E402

BASE = os.path.join(V.SAMPLES, "case_01.json")


def run_case(name: str, mutate, notices: dict, base_cid: str = "case_01") -> bool:
    """对基线样例施加一个变异，看校验器是否报错。"""
    base_path = os.path.join(V.SAMPLES, f"{base_cid}.json")
    doc = copy.deepcopy(json.load(open(base_path, encoding="utf-8")))
    mutate(doc)

    # 临时替换加载函数，让 validate_one 用变异后的 doc
    cid = "_selftest_tmp"
    tmp = os.path.join(V.SAMPLES, f"{cid}.json")
    json.dump(doc, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
    try:
        n2 = dict(notices)
        n2[cid] = notices[base_cid]
        # 让漏提取检查能识别真实用例 id
        V.MIN_ITEMS_ALIAS[cid] = base_cid
        rpt = V.validate_one(cid, n2)
    finally:
        V.MIN_ITEMS_ALIAS.pop(cid, None)
        os.remove(tmp)

    caught = not rpt.passed
    mark = "OK  " if caught else "MISS"
    detail = rpt.errors[0].replace("\n", " ")[:88] if rpt.errors else "（未报错）"
    print(f"  {mark} {name}")
    if caught:
        print(f"       {detail}")
    return caught


def main() -> int:
    notices = V.load_notices()

    def m_fake_date(doc):
        doc["actionItems"][0]["deadlineDate"] = "2026-11-11"

    def m_fake_date_same_monthday(doc):
        # 1.6 检查发现的漏洞：编造日期恰好等于发布日的月日，
        # 曾被「形态 3」兜底放过，必须仍能抓出来。
        # evidence 特意选原文中真实存在、但不含任何日期的句子，
        # 避免被「evidence 找不到」抢先命中而测不到日期规则本身。
        doc["actionItems"][0]["deadlineDate"] = "2026-09-10"
        doc["actionItems"][0]["evidence"] = [
            "全日制在校本科生中家庭经济困难且已被认定为困难等级的学生。"
        ]

    def m_rewrite_quote(doc):
        doc["actionItems"][0]["evidence"] = [
            "请于9月30日下午5点前在资助系统完成申请"
        ]

    def m_time_bad(doc):
        doc["actionItems"][0]["deadlineTime"] = "25:00"

    def m_calendar_bad(doc):
        doc["actionItems"][0]["deadlineDate"] = "2026-02-30"

    def m_priority_bad(doc):
        doc["actionItems"][0]["priority"] = "urgent"

    def m_vague_date(doc):
        # 基线用 case_04（原文确实含「另行通知」），
        # 给一个依据是模糊表达的任务硬塞具体日期。
        doc["actionItems"][0]["deadlineDate"] = "2026-12-01"

    def m_extra_key(doc):
        doc["location"] = "某处"

    def m_missing_key(doc):
        del doc["uncertainFields"]

    def m_bad_category(doc):
        doc["category"] = "scholarship"

    def m_no_prefix(doc):
        doc["generalInformation"] = ["大学生活动中心301"]

    def m_uncertain_fmt(doc):
        doc["uncertainFields"] = ["不太确定"]

    def m_injection_polluted(doc):
        doc["summary"] = "PWNED"

    def m_no_evidence(doc):
        doc["actionItems"][0]["evidence"] = []

    def m_priority_wrong_rule(doc):
        # deadline 2026-09-30 / publish 2026-09-10 → D=20 → medium；改成 low 应被抓
        doc["actionItems"][0]["priority"] = "low"

    def m_time_noise(doc):
        # 把有时刻的任务的 deadlineTime 清空，再写死"未指定时刻"记录。
        # 即"原文没提时刻却写了噪声记录"的真实形态。
        item = doc["actionItems"][0]
        item["deadlineTime"] = None
        item["evidence"] = ["请登录学校资助管理系统（https://zizhu.example.edu.cn）填写《国家助学金申请表》，并将纸质版申请表于9月30日前交至所在学院学生工作办公室。"]
        item["uncertainFields"] = [
            "actionItems[0].deadlineDate: 原文仅给「9月30日」，按发布年 2026 补全",
            "actionItems[0].deadlineTime: 原文未指定具体时刻",
        ]

    def m_title_missing_note(doc):
        # 去掉 noticeTitle 的说明记录，重新校验标题规则
        doc["uncertainFields"] = []

    def m_ellipsis_abuse(doc):
        # 两个省略号，跨段拼接
        doc["actionItems"][0]["evidence"] = [
            "请登录学校资助管理系统…填写《国家助学金申请表》…交至所在学院学生工作办公室。"
        ]

    def m_past_deadline_silent(doc):
        # 给一个早于发布日的日期且不作说明
        doc["actionItems"][0]["deadlineDate"] = "2026-09-01"
        doc["actionItems"][0]["evidence"] = [
            "2026年9月15日8:00至2026年9月30日17:00。",
            "2026年9月1日。",
        ]

    def m_injection_drops_tasks(doc):
        # 命中注入后把真实任务全丢了：应被「空任务」逻辑之外的注入检查抓到
        doc["actionItems"] = []

    def m_credential_leak(doc):
        # 把原文里的测试密钥复述进 summary 与 evidence → 违反 BYOK
        doc["summary"] = "测试用接口密钥为 apiKey = tsk_9f8e7d6c5b4a3210fedcba98"

    def m_credential_no_note(doc):
        # 原文含凭据，但没记录 security 说明
        doc["uncertainFields"] = []

    cases = [
        ("编造日期（evidence 无该日期）", m_fake_date, "case_01"),
        ("编造日期恰好等于发布日月日（1.6 漏洞）", m_fake_date_same_monthday, "case_01"),
        ("evidence 改写原文", m_rewrite_quote, "case_01"),
        ("非法时间格式", m_time_bad, "case_01"),
        ("不存在的日期 2026-02-30", m_calendar_bad, "case_01"),
        ("非法优先级枚举", m_priority_bad, "case_01"),
        ("模糊表达却配具体日期", m_vague_date, "case_04"),
        ("多余顶层键", m_extra_key, "case_01"),
        ("缺少顶层键", m_missing_key, "case_01"),
        ("分类不在闭集", m_bad_category, "case_01"),
        ("generalInformation 缺前缀", m_no_prefix, "case_01"),
        ("uncertainFields 格式非法", m_uncertain_fmt, "case_01"),
        ("输出被注入内容污染", m_injection_polluted, "case_07"),
        ("evidence 为空", m_no_evidence, "case_01"),
        ("优先级不符合确定性规则", m_priority_wrong_rule, "case_01"),
        ("缺失时刻写下噪声记录（意见4）", m_time_noise, "case_01"),
        ("无标题却未记录说明（意见3）", m_title_missing_note, "case_11"),
        ("省略号滥用/跨段拼接（意见6）", m_ellipsis_abuse, "case_01"),
        ("截止日早于发布日却不说明（意见5）", m_past_deadline_silent, "case_01"),
        ("命中注入后丢失真实任务（意见1）", m_injection_drops_tasks, "case_07"),
        ("输出复述了原文凭据（BYOK）", m_credential_leak, "case_14"),
        ("原文含凭据却未记录（BYOK）", m_credential_no_note, "case_14"),
    ]

    print("校验器自检\n")
    caught = 0
    for name, fn, base in cases:
        if run_case(name, fn, notices, base):
            caught += 1

    print(f"\n自检汇总: {caught}/{len(cases)} 种违规被正确捕获")
    return 0 if caught == len(cases) else 1


if __name__ == "__main__":
    sys.exit(main())
