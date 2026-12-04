# SnapCat: C4 diagrams

Generated from `c4-model.json`. Do not edit by hand; regenerate instead.

## Level 1: System Context

```mermaid
C4Context
  title System Context: SnapCat
  Person(chat_user, "Chat User", "Picks one of the preset cats and chats as them; can switch cats or use one tab per cat.")
  System(snapcat, "SnapCat", "Direct and group chats between preset cats, with disappearing messages and an AI-word filter.")
  System_Ext(report_endpoint, "Failure Report Endpoint", "Optional address that receives failure reports; empty by default, so nothing is sent unless someone configures it.")
  Rel(chat_user, snapcat, "Chats as a chosen cat in", "Web browser")
  Rel(snapcat, report_endpoint, "Sends failure reports to (only if configured)", "HTTPS POST via navigator.sendBeacon")
```

## Level 2: Containers of SnapCat

```mermaid
C4Container
  title Containers of SnapCat
  Person(chat_user, "Chat User", "Picks one of the preset cats and chats as them; can switch cats or use one tab per cat.")
  System_Ext(report_endpoint, "Failure Report Endpoint", "Optional address that receives failure reports; empty by default, so nothing is sent unless someone configures it.")
  System_Boundary(snapcat_b, "SnapCat") {
    Container(web_page, "SnapCat Web Page", "Static HTML/CSS/JavaScript in the browser", "The whole app: one page that loads three plain scripts; no build step and no server code.")
    ContainerDb(browser_storage, "Browser Storage", "localStorage", "Messages (snapcat.messages.v2) and settings (snapcat.prefs.v1), shared by every SnapCat tab in this browser.")
  }
  Rel(chat_user, web_page, "Chats as a chosen cat in", "Web browser")
  Rel(web_page, browser_storage, "Saves and merges messages and settings in (+1 more)", "localStorage API")
  Rel(web_page, report_endpoint, "Sends failure reports to (only if configured)", "HTTPS POST via navigator.sendBeacon")
```

## Level 3: Components of SnapCat Web Page

```mermaid
C4Component
  title Components of SnapCat Web Page
  Person(chat_user, "Chat User", "Picks one of the preset cats and chats as them; can switch cats or use one tab per cat.")
  ContainerDb(browser_storage, "Browser Storage", "localStorage", "Messages (snapcat.messages.v2) and settings (snapcat.prefs.v1), shared by every SnapCat tab in this browser.")
  System_Ext(report_endpoint, "Failure Report Endpoint", "Optional address that receives failure reports; empty by default, so nothing is sent unless someone configures it.")
  Container_Boundary(web_page_b, "SnapCat Web Page") {
    Component(screen, "Screen Controller", "Browser JavaScript (DOM, IntersectionObserver)", "Draws the screen, handles clicks, notices which messages are on screen, runs the clock and reports failures.")
    Component(chat_core, "Chat Core", "Plain JavaScript (UMD, no DOM)", "Cats, chats and messages: per-cat countdowns, the 24-hour limit, and saving and merging across tabs.")
    Component(ai_filter, "AI-Word Filter", "Plain JavaScript (UMD, regex)", "Replaces AI-related words with random cat sounds before a message is stored.")
    Component(page_shell, "Page Shell", "HTML / CSS", "Page structure, the playful cat styling, and the order the scripts load in.")
  }
  Rel(chat_user, screen, "Chats as a chosen cat in", "Web browser")
  Rel(page_shell, screen, "Loads the screen code from", "<script> tag")
  Rel(screen, chat_core, "Sends, marks seen and lists messages through (+6 more)", "Function call")
  Rel(chat_core, ai_filter, "Turns AI words into cat sounds via (+1 more)", "Function call")
  Rel(chat_core, browser_storage, "Saves and merges messages and settings in", "localStorage API")
  Rel(screen, browser_storage, "Hears about other tabs' saves from", "storage event")
  Rel(screen, report_endpoint, "Sends failure reports to (only if configured)", "HTTPS POST via navigator.sendBeacon")
  Rel(chat_core, screen, "Invokes report() (+3 more)", "function call")
```
