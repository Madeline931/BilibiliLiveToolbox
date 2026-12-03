/* Isolated Win32 smoke: no Toolbox instance, account, database or registry.
 * The test window is off-screen, unique per process, and never foregrounded.
 */
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <stdio.h>
#include <wchar.h>
static HWND target;
static HANDLE activation;
static wchar_t title[120], eventName[120];
static volatile LONG result=0;
static LRESULT CALLBACK wndproc(HWND h, UINT msg, WPARAM w, LPARAM l) {
    if(msg==WM_CLOSE){DestroyWindow(h);return 0;}
    return DefWindowProcW(h,msg,w,l);
}
static DWORD WINAPI second_instance(LPVOID unused){
    (void)unused;
    HWND h=FindWindowW(NULL,title);
    if(h!=target||IsWindowVisible(h)){InterlockedExchange(&result,-1);return 1;}
    HANDLE event=OpenEventW(EVENT_MODIFY_STATE,FALSE,eventName);
    if(!event||!SetEvent(event)){InterlockedExchange(&result,-2);if(event)CloseHandle(event);return 2;}
    CloseHandle(event);
    if(!ShowWindowAsync(h,SW_SHOW)||!ShowWindowAsync(h,SW_RESTORE)){InterlockedExchange(&result,-3);return 3;}
    for(int i=0;i<50;i++){
        if(IsWindowVisible(h)){InterlockedExchange(&result,1);return 0;}
        Sleep(10);
    }
    InterlockedExchange(&result,-4);return 4;
}
int main(void){
    const DWORD pid=GetCurrentProcessId();
    swprintf(title,120,L"Toolbox165 isolated hidden test %lu",(unsigned long)pid);
    swprintf(eventName,120,L"Local\\Toolbox165Test.%lu",(unsigned long)pid);
    WNDCLASSW wc={0};wc.lpfnWndProc=wndproc;wc.hInstance=GetModuleHandleW(NULL);wc.lpszClassName=L"Toolbox165Smoke";
    if(!RegisterClassW(&wc))return 10;
    activation=CreateEventW(NULL,FALSE,FALSE,eventName);
    target=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,wc.lpszClassName,title,WS_OVERLAPPED, -32000,-32000,100,80,NULL,NULL,wc.hInstance,NULL);
    if(!activation||!target||IsWindowVisible(target))return 11;
    HANDLE worker=CreateThread(NULL,0,second_instance,NULL,0,NULL);
    if(!worker)return 12;
    BOOL woke=FALSE;
    for(int i=0;i<250 && result==0;i++){
        MSG msg;while(PeekMessageW(&msg,NULL,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
        if(WaitForSingleObject(activation,0)==WAIT_OBJECT_0)woke=TRUE;
        Sleep(10);
    }
    if(WaitForSingleObject(activation,0)==WAIT_OBJECT_0)woke=TRUE;
    WaitForSingleObject(worker,1000);
    const BOOL visible=IsWindowVisible(target);
    ShowWindow(target,SW_HIDE);DestroyWindow(target);CloseHandle(worker);CloseHandle(activation);
    if(result!=1||!woke||!visible){fprintf(stderr,"FAIL result=%ld event=%d visible=%d\n",(long)result,(int)woke,(int)visible);return 13;}
    puts("PASS hidden top-level FindWindowW, named event wake, SW_SHOW/SW_RESTORE and visibility check");
    return 0;
}
