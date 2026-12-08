"""Real browser -> HTTP handler -> isolated fixture records -> durable DB -> UI."""
import argparse
import os

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--reports-only', action='store_true', help='Check report flows without writing settings or grammar search.')
reports_only = parser.parse_args().reports_only

base = os.getenv('LEARNING_TEST_URL', 'http://127.0.0.1:8765')


def open_sidebar_link(page, selector, width):
    if width <= 960:
        toggle = page.locator('#sidebarToggle')
        if toggle.is_visible() and toggle.get_attribute('aria-expanded') != 'true':
            toggle.click()
    page.locator(selector).click()


with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),
        args=['--no-sandbox'],
    )
    for width in ((390,) if reports_only else (1280, 390)):
        context = browser.new_context(viewport={'width': width, 'height': 950})
        context.add_init_script("localStorage.setItem('jwt','token-a'); localStorage.setItem('refresh_token','refresh-a');")
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base + '/#writing')
        if not reports_only:
            expect(page.locator('#koreanPrompt')).to_contain_text('나는 어제 친구와 이야기했다.')
            page.locator('#expandInput').fill('I talked with a friend yesterday.')
            page.locator('#expandInput').press('Enter')
            expect(page.locator('#feedbackTitle')).to_have_text('정답')
            expect(page.locator('[data-learning-link="settings"]')).to_have_count(0)
            expect(page.locator('#learning-settings')).to_have_count(0)

        # 1. Dedicated Learning Analysis page (analysis only)
        open_sidebar_link(page, '[data-learning-link="analysis"]', width)
        expect(page.locator('#learning-analysis')).to_be_visible()
        expect(page.locator('#learning-notebook')).to_be_hidden()
        expect(page.locator('#analysisStats')).to_contain_text('50%')
        expect(page.locator('#tabAnalysisNotebook')).to_have_count(0)

        # 2. Dedicated Mistake Notebook page (separated from analysis, Master-Detail split view)
        open_sidebar_link(page, '[data-learning-link="notebook"]', width)
        expect(page.locator('#learning-notebook')).to_be_visible()
        expect(page.locator('#learning-analysis')).to_be_hidden()
        expect(page.locator('#weakExpressions .notebook-master')).to_be_visible()
        expect(page.locator('#weakExpressions .notebook-detail')).to_be_visible()
        page.locator('#btnReportReview').click()
        expect(page.locator('#chatPanel')).to_be_hidden()
        expect(page.locator('#weakExpressions .mistake-rewrite-input').first).to_be_visible()
        expect(page.locator('#notebookMessage')).to_contain_text('even though')
        expect(page.locator('#weakExpressions')).to_contain_text('even though')
        page.locator('#weakExpressions .source-link', has_text='학습 기록 #2').click()
        expect(page.locator('#learning-history')).to_be_visible()
        expect(page.locator('#record-2')).to_have_class('source-highlight')

        # 3. Return to Learning Analysis and generate verified summary
        open_sidebar_link(page, '[data-learning-link="analysis"]', width)
        expect(page.locator('#learning-analysis')).to_be_visible()
        page.get_by_role('button', name='내 학습 요약 보기').click()
        expect(page.locator('#reportRunStatus')).to_contain_text('완료')
        expect(page.locator('#savedReport')).to_contain_text('50%')
        expect(page.locator('#btnApproveReport, #reportDecisions')).to_have_count(0)
        page.request.post(base + '/test/control', data={'mode': 'empty'})
        page.get_by_role('button', name='내 학습 요약 보기').click()
        expect(page.locator('#reportMessage')).to_contain_text('읽을 학습 기록이 없습니다')
        expect(page.locator('#savedReport')).to_contain_text('50%')

        page.request.post(base + '/test/control', data={'mode': 'wrong'})
        page.get_by_role('button', name='내 학습 요약 보기').click()
        expect(page.locator('#reportMessage')).to_contain_text('검토 실패')
        expect(page.locator('#savedReport')).to_contain_text('50%')
        expect(page.locator('#reportRunStatus')).to_contain_text('실패')
        page.reload()
        expect(page.locator('#reportRunStatus')).to_contain_text('실패')
        page.request.post(base + '/test/control', data={'mode': 'normal'})
        page.locator('#savedReport summary').click()
        page.locator('#savedReport .source-link', has_text='학습 기록 #2').click()
        expect(page.locator('#learning-history')).to_be_visible()
        expect(page.locator('#record-2')).to_have_class('source-highlight')

        if not reports_only and width == 1280:
            expect(page.locator('[data-learning-link="grammar"]')).to_have_count(0)
            expect(page.locator('#learning-grammar')).to_have_count(0)
            page.locator('#chatFab').click()
            page.get_by_role('button', name='3. 문법 뜻으로 찾기', exact=True).click()
            expect(page.locator('#chatInput')).to_have_attribute('placeholder', "문법 질문 입력 (끝내려면 '그만')")
            page.locator('#chatInput').fill('현재완료는 언제 써?')
            page.locator('#chatForm button[type="submit"]').click()
            expect(page.locator('#chatLog')).to_contain_text('가까운 문법 자료 3개', timeout=90000)
            expect(page.locator('#chatLog')).to_contain_text('have 또는 has')
            page.locator('#closeChat').click()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'mobile overflow'
        assert not errors, errors
        context.close()

    # Account A: AWS reading + Admin sub-pages (Report -> Runs evidence jump -> Approve)
    context = browser.new_context(viewport={'width': 1280, 'height': 950})
    context.add_init_script("localStorage.setItem('jwt','token-a'); localStorage.setItem('refresh_token','refresh-a');")
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base + '/#aws-reading')
    page.locator('#awsArticleList button').first.click()
    page.locator('#awsTranslation').fill('EC2는 확장 가능한 컴퓨팅 용량을 제공합니다.')
    page.get_by_role('button', name='번역 제출하고 비교하기').click()
    expect(page.locator('#awsTranslationResult')).to_contain_text('참고 번역')
    open_sidebar_link(page, '[data-learning-link="analysis"]', 1280)
    expect(page.locator('#reportCharts .source-link', has_text='AWS 번역 열기').first).to_be_visible()
    page.get_by_role('button', name='내 학습 요약 보기').click()
    expect(page.locator('#reportMessage')).to_contain_text('학습 요약을 갱신했습니다')

    # Admin 2-depth sidebar navigation
    open_sidebar_link(page, '[data-learning-link="admin"]', 1280)
    expect(page.locator('#adminPanelReport')).to_be_visible()
    expect(page.locator('[data-admin-sub="aws"]')).to_have_count(0)
    expect(page.locator('#adminPanelAws')).to_have_count(0)
    expect(page.locator('#adminPanelRuns')).to_be_hidden()
    page.get_by_role('button', name='운영 보고서 만들기').click()
    preview = page.locator('#adminReportPreview')
    expect(preview).to_contain_text('전체 실행')
    expect(page.locator('#adminSavedReport')).to_contain_text('아직 저장한 운영 보고서가 없습니다')
    expect(preview).to_contain_text('최근 7일과 직전 7일 실패 비교')
    increasing = preview.locator('details', has_text='문법 검색 · 1건 → 2건 (+1)')
    increasing.locator('summary').click()
    evidence = increasing.locator('.source-link').first
    run_id = evidence.inner_text().split('#')[1].split()[0]
    evidence.click()
    expect(page.locator('#adminPanelRuns')).to_be_visible()
    expect(page.locator('#adminPanelReport')).to_be_hidden()
    expect(page.locator('#adminRuns .source-highlight')).to_contain_text('문법 검색 · 실패')
    page.locator('#adminBackToReport').click()
    expect(page.locator('#adminPanelReport')).to_be_visible()
    page.get_by_role('button', name='확인한 운영 보고서 저장').click()
    expect(page.locator('#adminSavedReport')).to_contain_text('전체 실행')
    expect(preview).to_be_hidden()

    # Saved links to the former review page open the report.
    page.goto(base + '/#learning-admin-aws')
    expect(page).to_have_url(base + '/#learning-admin-report')
    expect(page.locator('#adminPanelReport')).to_be_visible()
    expect(page.locator('#adminPanelRuns')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'desktop overflow'
    assert not errors, errors
    context.close()

    # Account B cannot trigger report generation; no provider calls occur.
    context = browser.new_context()
    context.add_init_script("localStorage.setItem('jwt','token-b')")
    page = context.new_page()
    page.goto(base + '/#learning-analysis')
    page.get_by_role('button', name='내 학습 요약 보기').click()
    expect(page.locator('#reportMessage')).to_contain_text('사용할 수 없는 기능')
    expect(page.locator('#reportRunStatus')).to_contain_text('차단')
    response = page.request.get(base + '/api/learning/dashboard', headers={'Authorization': 'Bearer token-b'})
    data = response.json()
    assert data['report'] is None
    assert page.request.get(base + '/api/admin/dashboard', headers={'Authorization': 'Bearer token-b'}).status == 403
    assert page.request.get(base + f'/api/admin/run?id={run_id}', headers={'Authorization': 'Bearer token-b'}).status == 403
    assert 'runs' not in data
    assert data['latest_report_run']['status'] == 'blocked'
    assert set(data['latest_report_run']) == {'status', 'reason', 'created_at'}
    assert page.request.get(base + '/server.py').status == 403
    assert page.request.get(base + '/data/review.db').status == 403
    browser.close()
print('Passed: sidebar layout, separated analysis & notebook, 2-depth admin views, evidence jump, approval, account denial.')
if not reports_only:
    print('Passed: writing settings on desktop/mobile and chatbot grammar search on desktop.')
