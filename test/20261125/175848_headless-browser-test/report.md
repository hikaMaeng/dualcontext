# Headless Browser Test

- status: failed
- mode: scenario
- inputUrl: http://127.0.0.1:18199
- testedUrl: http://127.0.0.1:18199/
- finalUrl: http://127.0.0.1:18199/#runs/1
- documentStatus: 200
- title: dualcontext
- mainPresent: true
- consoleErrors: 0
- pageErrors: 0
- trace: F:\dev\dualcontext\test\20261125\175848_headless-browser-test\trace.zip
- screenshots: 2

## Screenshots
- F:\dev\dualcontext\test\20261125\175848_headless-browser-test\screenshots\item-skipped.png
- F:\dev\dualcontext\test\20261125\175848_headless-browser-test\screenshots\failure-10-assertText.png

## Step Results
- 1. goto: passed
- 2. assertRole: passed
- 3. click: passed
- 4. assertText: passed
- 5. assertText: passed
- 6. assertText: passed
- 7. screenshot: passed
- 8. click: passed
- 9. assertText: passed
- 10. assertText: failed - locator.waitFor: Timeout 10000ms exceeded.
Call log:
[2m  - waiting for getByText('시험 보증 문서').first() to be visible[22m
[2m    24 × locator resolved to hidden <pre class="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-sidebar p-3 font-mono text-xs group-data-[expanded=true]/panel:max-h-[70vh]"># 참고 자료↵↵질의: 보증 조건: 장비 보증 조건↵↵조사원들이 질의와 관련해 모은 자료…</pre>[22m


## Browser Errors
