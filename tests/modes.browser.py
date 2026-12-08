"""Three primary modes: navigation, real HTTP persistence, retries and account isolation."""
import os
from playwright.sync_api import sync_playwright, expect

base = os.getenv('LEARNING_TEST_URL', 'http://127.0.0.1:8765')


def open_mode(page, mode, width):
    if width <= 960:
        page.locator('#sidebarToggle').click()
    page.locator(f'[data-mode-link="{mode}"]').click()


def check_settings_chat(page, mode):
    opener = page.locator(f'[data-practice-mode="{mode}"] [data-open-settings-chat]')
    opener.click()
    expect(page.locator('#chatPanel')).to_be_visible()
    expect(page.locator('#chatInput')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#chatPanel')).to_be_hidden()
    expect(opener).to_be_focused()


def check_auth_keyboard(page, width):
    requests = []

    def auth_reply(route):
        requests.append(route.request.url.rsplit('/', 1)[-1])
        route.fulfill(json={'message': '가입했습니다.'} if requests[-1] == 'signup'
                      else {'token': 'token-learner', 'refresh_token': 'fixture-refresh'})

    page.route('**/api/signup', auth_reply)
    page.route('**/api/login', auth_reply)
    if width <= 960:
        page.locator('#sidebarToggle').click()
    login = page.locator('#authBtn')
    login.click()
    expect(page.locator('#authUsername')).to_be_focused()
    page.keyboard.press('Escape')
    expect(page.locator('#authBox')).to_be_hidden()
    expect(login).to_be_focused()
    login.click()
    page.locator('#toggleAuth').click()
    page.locator('#authUsername').fill('test-user')
    page.locator('#authPwd').fill('test-password')
    page.locator('#authPwd').press('Enter')
    expect(page.locator('#authMsg')).to_have_text('가입했습니다.')
    page.locator('#authPwd').press('Enter')
    expect(page.locator('#authBox')).to_be_hidden()
    expect(login).to_have_text('로그아웃')
    assert requests == ['signup', 'login']


def check_guide_navigation(page, width):
    page.goto(base + '/')
    expect(page.locator('#introMode')).to_be_visible(timeout=3000)
    expect(page.locator('[data-practice-mode="writing"]')).to_be_hidden()
    expect(page.locator('[data-mode-link="intro"]')).to_have_attribute('aria-current', 'page')
    if width <= 960:
        expect(page.locator('#mobileCurrentView')).to_have_text('소개 · 사용법')

    page.goto(base + '/#architecture')
    expect(page.locator('#architectureMode')).to_be_visible(timeout=3000)
    expect(page.get_by_role('heading', name='수업에서 배운 기술을 어디에 썼나요?')).to_be_visible(timeout=3000)
    lessons = page.locator('#architectureMode .lesson-source')
    expect(lessons).to_have_count(8)
    expect(lessons.first).to_be_visible()
    expect(lessons.last).to_be_visible()
    expect(page.locator('[data-mode-link="architecture"]')).to_have_attribute('aria-current', 'page')
    if width <= 960:
        expect(page.locator('#mobileCurrentView')).to_have_text('아키텍처')
    assert page.locator('.architecture-diagram').evaluate("""async diagram => {
      await document.fonts.ready;
      return [...diagram.querySelectorAll('.diagram-node')].every(node => {
        const box = node.querySelector('rect').getBBox();
        return [...node.querySelectorAll('text')].every(text => {
          const label = text.getBBox();
          return label.x + label.width <= box.width;
        });
      });
    }"""), 'diagram text overflows a node'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'architecture overflows'

    brand = page.locator('.mobile-brand' if width <= 960 else '.sidebar-head .brand')
    brand.click()
    expect(page.locator('#introMode')).to_be_visible()
    expect(page.locator('#architectureMode')).to_be_hidden()
    page.go_back()
    expect(page.locator('#architectureMode')).to_be_visible()
    open_mode(page, 'intro', width)
    expect(page.locator('#introShowcase')).to_be_visible()
    page.locator('#introMode [data-intro-mode="architecture"]').click()
    expect(page.locator('#architectureMode')).to_be_visible()
    expect(page.locator('#introShowcase')).to_be_hidden()


def check_intro_correction(page):
    requests = []

    def reply(route):
        requests.append(route.request.post_data_json)
        if len(requests) == 1:
            route.fulfill(status=503, json={'error': 'AI 학습 도우미에 연결할 수 없어요.'})
        else:
            route.fulfill(json={'reply': '저는 AI 학습 도우미예요. 전치사 to 뒤에는 meeting을 써요.'})

    page.route('**/chat', reply)
    page.goto(base + '/#intro')
    expect(page.locator('#introShowcase')).to_be_visible(timeout=3000)
    expect(page.locator('#introStepCounter')).to_have_text('1 / 4')
    expect(page.locator('#introWindowUrl')).to_contain_text('#writing')
    expect(page.locator('#introPanelWriting')).to_be_visible()
    expect(page.locator('#introPanelAws')).to_be_hidden()

    page.locator('#introTabAws').click()
    expect(page.locator('#introStepCounter')).to_have_text('2 / 4')
    expect(page.locator('#introWindowUrl')).to_contain_text('#aws-reading')
    expect(page.locator('#introPanelAws')).to_be_visible()
    expect(page.locator('#introPanelWriting')).to_be_hidden()

    page.locator('#introNextScene').click()
    expect(page.locator('#introStepCounter')).to_have_text('3 / 4')
    expect(page.locator('#introWindowUrl')).to_contain_text('#interview')
    expect(page.locator('#introPanelInterview')).to_be_visible()

    toggle_play = page.locator('#introTogglePlay')
    toggle_play.click()
    expect(toggle_play).to_have_attribute('aria-pressed', 'true')
    expect(toggle_play).to_have_text('자동 재생')

    page.locator('#introTabAssistant').click()
    expect(page.locator('#introPanelAssistant')).to_be_visible()
    page.locator('#introOpenAssistant').click()
    expect(page.locator('#chatPanel')).to_be_visible()
    page.locator('#closeChat').click()
    expect(page.locator('#chatPanel')).to_be_hidden()

    start = page.get_by_role('button', name='예시 문장 교정받기', exact=True)
    expect(start).to_be_visible(timeout=3000)
    assert not requests, 'opening the introduction should not send a chat request'
    expect(page.locator('#introCorrection')).to_be_hidden()
    start.click()
    expect(page.get_by_text('I look forward to meeting you.', exact=True)).to_be_visible()
    expect(page.locator('#introAiStatus')).to_contain_text('연결할 수 없어요')
    expect(page.locator('#authBox')).to_be_hidden()

    page.get_by_role('button', name='이 표현 다시 쓰기', exact=True).click()
    answer = 'I look forward to working with the new team.'
    practice = page.get_by_role('textbox', name='내 영어 문장')
    expect(practice).to_be_focused()
    assert not page.get_by_text(answer, exact=True).is_visible()
    practice.fill(answer.replace('working', 'work'))
    page.get_by_role('button', name='예시 답안과 비교하기', exact=True).click()
    expect(page.locator('#introSubmittedAnswer')).to_have_text(answer.replace('working', 'work'))
    expect(page.get_by_text(answer, exact=True)).to_be_visible()

    page.get_by_role('button', name='AI 해설 다시 받기', exact=True).click()
    expect(page.locator('#introAiReply')).to_contain_text('전치사 to 뒤에는 meeting을 써요.')
    expect(practice).to_have_value(answer.replace('working', 'work'))
    assert len(requests) == 2 and requests[0] == requests[1], requests
    assert 'I look forward to meet you.' in requests[0]['message']
    assert requests[0]['history'] == []
    assert not page.evaluate('document.documentElement.scrollWidth > innerWidth'), 'intro overflows'


with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),
        args=['--no-sandbox'],
    )
    for width in (1280, 375):
        context = browser.new_context(viewport={'width': width, 'height': 1000})
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base + '/#interview')
        page.wait_for_function('getComputedStyle(document.querySelector(".practice-modes")).display === "grid"')
        expect(page.locator('#interviewMode')).to_be_visible()
        expect(page.locator('[data-practice-mode="writing"]')).to_be_hidden()
        expect(page.locator('#interviewQuestion')).to_contain_text('introduce yourself')
        check_settings_chat(page, 'interview')
        interview_input = page.locator('#interviewAnswer')
        interview_input.fill('  ')
        interview_input.press('Control+Enter')
        expect(page.locator('#interviewAnswerError')).to_have_text('영어 답변을 먼저 입력해 주세요.')
        expect(interview_input).to_be_focused()
        answer = 'I checked the server logs and found an error. I worked with my team and resolved the incident.'
        interview_input.fill(answer)
        expect(page.locator('#interviewAnswerError')).to_be_empty()
        page.route('**/api/practice/interview/answer', lambda route: route.abort(), times=1)
        page.get_by_role('button', name='답변하고 다음 질문', exact=True).click()
        expect(page.locator('#interviewMessage')).to_contain_text('입력은 유지')
        expect(page.locator('#interviewAnswer')).to_have_value(answer)
        page.get_by_role('button', name='답변하고 다음 질문', exact=True).click()
        expect(page.locator('#interviewQuestion')).to_contain_text('technical issue')
        expect(page.locator('#interviewProgress')).to_contain_text('1/3')
        page.reload()
        page.locator('#interviewHistoryPanel summary').click()
        page.locator('#interviewHistory button').filter(has_text='1/3').click()
        expect(page.locator('#interviewProgress')).to_contain_text('1/3')
        for expected_count in (2, 3):
            page.locator('#interviewAnswer').fill(answer)
            page.get_by_role('button', name='답변하고 다음 질문', exact=True).click()
            expect(page.locator('#interviewProgress')).to_contain_text(f'{expected_count}/3')
        expect(page.locator('#interviewSummary')).to_be_visible()
        expect(page.locator('#interviewCurrent')).to_be_hidden()
        expect(page.locator('#interviewTranscript')).to_contain_text('답변 구성 점검')

        open_mode(page, 'aws-reading', width)
        expect(page.locator('#awsReadingMode')).to_be_visible()
        expect(page.locator('#interviewMode')).to_be_hidden()
        page.locator('#awsArticleList button').first.click()
        expect(page.locator('#awsLatestSourceLink')).to_have_attribute('href', 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/concepts.html')
        expect(page.locator('#awsExcerpt')).to_contain_text('hardware up front')
        expect(page.locator('#awsArticleMeta')).to_contain_text('129단어')
        expect(page.locator('#awsTranslationResult')).to_be_hidden()
        translation_input = page.locator('#awsTranslation')
        submit_translation = page.get_by_role('button', name='번역 제출하고 비교하기')
        submit_translation.click()
        expect(page.locator('#awsTranslationError')).to_have_text('한국어 번역을 먼저 입력해 주세요.')
        expect(translation_input).to_be_focused()
        translation_input.fill('EC2는 필요에 따라 확장 가능한 컴퓨팅 용량을 제공합니다.')
        expect(page.locator('#awsTranslationError')).to_be_empty()
        submit_translation.click()
        expect(page.locator('#awsTranslationResult')).to_contain_text('참고 번역')
        expect(page.locator('#awsTranslationResult')).to_contain_text('정오 판정은 아닙니다')
        expect(page.locator('#awsArticleList button').first.get_by_text('✓ 완료')).to_be_visible()
        expect(page.locator('#btnNextAwsArticle')).to_have_count(0)
        page.locator('#awsArticleList button').filter(has_text='S3').click()
        expect(page.locator('#awsArticleTitle')).to_contain_text('S3')
        page.locator('#awsArticleList button').first.click()
        expect(page.locator('#awsTranslation')).to_have_value('EC2는 필요에 따라 확장 가능한 컴퓨팅 용량을 제공합니다.')
        expect(page.locator('#translationHistory')).to_contain_text('EC2')
        page.reload()
        expect(page.locator('#translationHistory')).to_contain_text('EC2')
        open_mode(page, 'writing', width)
        expect(page.locator('[data-practice-mode="writing"]')).to_be_visible()
        expect(page.locator('#awsReadingMode')).to_be_hidden()
        expect(page.locator('#koreanPrompt')).to_contain_text('나는 어제 친구와 이야기했다.')
        check_settings_chat(page, 'writing')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'page overflows'
        assert not errors, errors
        context.close()
        other = browser.new_context(viewport={'width': width, 'height': 1000})
        other_page = other.new_page()
        other_page.goto(base + '/#interview')
        expect(other_page.locator('#interviewProgress')).to_contain_text('0/3')
        expect(other_page.locator('#interviewHistory')).not_to_contain_text('3/3')
        check_auth_keyboard(other_page, width)
        other.close()
    for width in (1280, 390, 360):
        page = browser.new_page(viewport={'width': width, 'height': 844})
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        check_guide_navigation(page, width)
        check_intro_correction(page)
        assert not errors, errors
        page.close()
    browser.close()
print('Three modes desktop/mobile: guest ownership, interview follow-ups/resume/retry/finish, AWS sources/translation/history, writing navigation passed')
print('Intro correction: no login, AI retry, practice comparison and responsive layout passed')
print('Guide navigation: direct PBL link, browser history, architecture labels, and responsive layout passed')
