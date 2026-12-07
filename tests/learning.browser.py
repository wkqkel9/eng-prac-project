"""Real browser -> HTTP handler -> isolated fixture records -> durable DB -> UI."""
from playwright.sync_api import sync_playwright, expect
import os

base = os.getenv('LEARNING_TEST_URL', 'http://127.0.0.1:8765')
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--no-sandbox'])
    for width in (1280, 390):
        context = browser.new_context(viewport={'width': width, 'height': 950})
        context.add_init_script("localStorage.setItem('jwt','token-a'); localStorage.setItem('refresh_token','refresh-a');")
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base)
        expect(page.locator('#koreanPrompt')).to_contain_text('나는 어제 친구와 이야기했다.')
        page.locator('#expandInput').fill('I talked with a friend yesterday.')
        page.locator('#expandInput').press('Enter')
        expect(page.locator('#feedbackTitle')).to_have_text('정답')
        expect(page.locator('[data-learning-link="settings"]')).to_have_count(0)
        expect(page.locator('#learning-settings')).to_have_count(0)
        page.locator('#writingTopic').fill('협업')
        page.locator('#writingLevel').select_option('B2')
        page.locator('#writingPreferencesForm button').click()
        expect(page.locator('#writingSettingsMessage')).to_contain_text('협업')
        page.reload()
        expect(page.locator('#writingTopic')).to_have_value('협업')
        expect(page.locator('#writingLevel')).to_have_value('B2')

        page.get_by_role('link', name='학습 분석').click()
        page.get_by_role('button', name='보고서 만들기').click()
        expect(page.locator('#reportPreview')).to_be_visible()
        expect(page.locator('#reportPreview')).to_contain_text('50%')
        page.get_by_role('button', name='확인한 보고서 저장').click()
        expect(page.locator('#savedReport')).to_contain_text('50%')
        expect(page.locator('#reportPreview')).to_be_hidden()
        page.request.post(base + '/test/control', data={'mode': 'empty'})
        page.get_by_role('button', name='보고서 만들기').click()
        expect(page.locator('#reportMessage')).to_contain_text('읽을 학습 기록이 없습니다')
        expect(page.locator('#savedReport')).to_contain_text('50%')

        page.request.post(base + '/test/control', data={'mode': 'wrong'})
        page.get_by_role('button', name='보고서 만들기').click()
        expect(page.locator('#reportMessage')).to_contain_text('검토 실패')
        expect(page.locator('#savedReport')).to_contain_text('50%')
        expect(page.locator('#learningRuns')).to_contain_text('실패')
        page.request.post(base + '/test/control', data={'mode': 'normal'})
        page.locator('#savedReport summary').click()
        page.locator('#savedReport .source-link').first.click()
        expect(page.locator('#learning-history')).to_be_visible()
        expect(page.locator('#record-2')).to_have_class('source-highlight')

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
    # Account B cannot trigger report generation; no provider calls occur.
    context = browser.new_context()
    context.add_init_script("localStorage.setItem('jwt','token-b')")
    page = context.new_page()
    page.goto(base + '/#learning-analysis')
    page.get_by_role('button', name='보고서 만들기').click()
    expect(page.locator('#reportMessage')).to_contain_text('사용할 수 없는 기능')
    response = page.request.get(base + '/api/learning/dashboard', headers={'Authorization': 'Bearer token-b'})
    data = response.json()
    assert data['report'] is None
    assert any(r['status'] == 'blocked' and r['external_calls'] == 0 for r in data['runs'])
    assert page.request.get(base + '/server.py').status == 403
    assert page.request.get(base + '/data/review.db').status == 403
    browser.close()
print('Desktop/mobile: saved settings, reports, approvals, source links, empty/mismatch preservation, chatbot grammar search, account B denial passed')
