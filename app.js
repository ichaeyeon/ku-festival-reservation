/**
 * 고려대학교 대동제 좌석 티켓팅 서비스 (V2.0)
 * Vanilla JS Application State & Controller
 */

// --- 1. Mock Data & LocalStorage Initialization ---

const STUDENT_WHITELIST = {
    "2026130544": { name: "이채연", password: "1" },
    "2026130123": { name: "홍길동", password: "1" }
};

// Initial concert schedules and basic settings
const DEFAULT_CONCERTS = [
    {
        id: "day1",
        date: "DAY 1 - 5.20 (수)",
        dateFull: "2026년 5월 20일 (수)",
        title: "입실렌티: 청춘의 열기",
        lineup: "Red Velvet, Dynamic Duo, KU Band",
        totalSeats: 80,
        rows: 8,
        cols: 10
    },
    {
        id: "day2",
        date: "DAY 2 - 5.21 (목)",
        dateFull: "2026년 5월 21일 (목)",
        title: "입실렌티: 적색지대의 함성",
        lineup: "PSY, IVE, Heize",
        totalSeats: 80,
        rows: 8,
        cols: 10
    },
    {
        id: "day3",
        date: "DAY 3 - 5.22 (금)",
        dateFull: "2026년 5월 22일 (금)",
        title: "입실렌티: 지.야.의 함성",
        lineup: "NewJeans, QWER, Tiger Band",
        totalSeats: 80,
        rows: 8,
        cols: 10
    }
];

// Load or initialize state from localStorage
let state = {
    currentUser: null,           // { studentId: "2026130544" }
    concerts: [],                // list of concerts with seat matrices
    bookings: {},                // studentId -> booking object
    tempHold: null,              // { concertId, zone, seatIndex, expiresAt }
    admittedTickets: {}          // ticketUid -> { admittedAt }
};

// Helper: Save state to localStorage
function saveStateToLocalStorage() {
    localStorage.setItem("ku_ticketing_v2_state", JSON.stringify(state));
}

// Helper: Load state
function loadStateFromLocalStorage() {
    const saved = localStorage.getItem("ku_ticketing_v2_state");
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            
            // Strictly check if parsed database has concerts and zones
            if (
                parsed && 
                typeof parsed === 'object' && 
                parsed.concerts && 
                Array.isArray(parsed.concerts) && 
                parsed.concerts.length > 0 && 
                parsed.concerts[0].zones && 
                parsed.concerts[0].zones.A &&
                Array.isArray(parsed.concerts[0].zones.A)
            ) {
                state = parsed;
                
                // Repair secondary tables if missing
                let needsSave = false;
                if (!state.bookings || typeof state.bookings !== 'object') {
                    state.bookings = {};
                    needsSave = true;
                }
                if (!state.admittedTickets || typeof state.admittedTickets !== 'object') {
                    state.admittedTickets = {};
                    needsSave = true;
                }
                if (needsSave) {
                    saveStateToLocalStorage();
                }
            } else {
                // Outdated or corrupted database detected: Reset database, but preserve active login session
                console.warn("Outdated or malformed database structure. Resetting mock database...");
                const activeSession = parsed ? parsed.currentUser : null;
                initializeMockDatabase();
                if (activeSession) {
                    state.currentUser = activeSession;
                    saveStateToLocalStorage();
                }
            }

            // Re-validate temporal locks on load
            if (state.tempHold && Date.now() > state.tempHold.expiresAt) {
                rollbackTempHold();
            }
        } catch (e) {
            console.error("Error parsing saved state, resetting...", e);
            initializeMockDatabase();
        }
    } else {
        initializeMockDatabase();
    }
}



// Set up mock data
function initializeMockDatabase() {
    state.currentUser = null;
    state.bookings = {};
    state.tempHold = null;
    state.admittedTickets = {};
    
    // Setup concerts with empty seat grids (null = available)
    state.concerts = DEFAULT_CONCERTS.map(c => {
        const zones = { A: [], B: [], C: [], D: [] };
        // Pre-fill seat arrays
        for (const zone in zones) {
            // Populate seats. Let's pre-occupy some seats randomly to make it look realistic (approx. 40% filled)
            const seatArray = [];
            for (let i = 0; i < c.totalSeats; i++) {
                // Seed random seats (avoiding index 44 and 45 for user's easy testing of A45)
                const isOccupied = i !== 44 && i !== 45 && Math.random() < 0.45;
                seatArray.push(isOccupied ? "2026130888" : null); // Mock student ID for occupied seats
            }
            zones[zone] = seatArray;
        }
        return {
            ...c,
            zones: zones
        };
    });
    saveStateToLocalStorage();
}

// --- 2. Timer Variables ---
let countdownInterval = null;
const LOCK_DURATION_MS = 3 * 60 * 1000; // 3 minutes

// --- 3. QR Code Mock Generator (Deterministic SVG matrix) ---
// Generates standard QR visual pattern: 21x21 dots, including 3 corner Finder Patterns.
function generateQR(text) {
    const size = 21;
    const matrix = Array(size).fill().map(() => Array(size).fill(0));
    
    // Helper: Draw corner finder patterns (7x7 outline and 3x3 solid center)
    function drawFinder(x, y) {
        for (let r = 0; r < 7; r++) {
            for (let c = 0; c < 7; c++) {
                if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
                    matrix[y + r][x + c] = 1;
                }
            }
        }
    }
    
    // Draw 3 Finder Patterns
    drawFinder(0, 0); // Top-Left
    drawFinder(size - 7, 0); // Top-Right
    drawFinder(0, size - 7); // Bottom-Left
    
    // Deterministic generation based on input text hash
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
        hash = text.charCodeAt(i) + ((hash << 5) - hash);
    }
    
    // Fill the rest with pseudo-random pixels based on hash seed
    let seed = Math.abs(hash);
    function pseudoRandom() {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    }
    
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            // Skip finder patterns areas
            if ((r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8)) {
                continue;
            }
            // Draw random dot based on deterministic seed
            matrix[r][c] = pseudoRandom() > 0.5 ? 1 : 0;
        }
    }
    
    // Render to SVG path or rects
    const cellSize = 6;
    const padding = 10;
    const totalSize = size * cellSize + padding * 2;
    
    let rects = "";
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c] === 1) {
                rects += `<rect x="${padding + c * cellSize}" y="${padding + r * cellSize}" width="${cellSize}" height="${cellSize}" fill="#0b0f19" />`;
            }
        }
    }
    
    return `
        <svg viewBox="0 0 ${totalSize} ${totalSize}" width="100%" height="100%" style="background:#fff;">
            ${rects}
        </svg>
    `;
}

// --- 4. Toast and Modal Utilities ---

function showToast(message, type = 'info') {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    
    let icon = "💡";
    if (type === 'success') icon = "✅";
    if (type === 'error') icon = "❌";
    
    toast.innerHTML = `
        <span class="toast-icon">${icon}</span>
        <span class="toast-message">${message}</span>
    `;
    
    container.appendChild(toast);
    
    // Slide in and then remove
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(20px)';
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}

// Custom Modal Handler
let modalConfirmCallback = null;
let modalCancelCallback = null;

function showCustomModal(title, body, onConfirm, onCancel = null) {
    document.getElementById("modal-title").innerText = title;
    document.getElementById("modal-body").innerText = body;
    
    modalConfirmCallback = onConfirm;
    modalCancelCallback = onCancel;
    
    const container = document.getElementById("modal-container");
    container.classList.remove("hidden");
}

function hideCustomModal() {
    document.getElementById("modal-container").classList.add("hidden");
    modalConfirmCallback = null;
    modalCancelCallback = null;
}

// Hook Modal buttons
document.getElementById("modal-btn-confirm").addEventListener("click", () => {
    if (modalConfirmCallback) modalConfirmCallback();
    hideCustomModal();
});

document.getElementById("modal-btn-cancel").addEventListener("click", () => {
    if (modalCancelCallback) modalCancelCallback();
    hideCustomModal();
});

// --- 5. Screen Navigation ---

function showScreen(screenId) {
    // Hide all screens
    const screens = document.querySelectorAll(".screen");
    screens.forEach(s => s.classList.remove("active"));
    
    // Show target screen
    const target = document.getElementById(screenId);
    if (target) {
        target.classList.add("active");
    }
    
    // Sync navigation bar active states
    document.querySelectorAll(".nav-item").forEach(btn => btn.classList.remove("active"));
    if (screenId === "screen-concerts" || screenId === "screen-seats") {
        document.getElementById("nav-btn-book").classList.add("active");
    } else if (screenId === "screen-ticket") {
        document.getElementById("nav-btn-my").classList.add("active");
    } else if (screenId === "screen-admin") {
        document.getElementById("nav-btn-admin").classList.add("active");
    }
    
    // Trigger specific page-load hooks
    if (screenId === "screen-concerts") {
        renderConcertList();
    } else if (screenId === "screen-seats") {
        renderSeatGrid();
    } else if (screenId === "screen-ticket") {
        renderMyTicket();
    } else if (screenId === "screen-admin") {
        initAdminPanel();
    }
}

// --- 6. Auth Flows ---

document.getElementById("auth-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const studentId = document.getElementById("input-student-id").value.trim();
    const password = document.getElementById("input-password").value;
    const banner = document.getElementById("auth-error-banner");
    
    if (STUDENT_WHITELIST[studentId]) {
        // Successful mock login
        state.currentUser = { studentId: studentId };
        saveStateToLocalStorage();
        
        banner.classList.add("hidden");
        document.getElementById("main-header").classList.remove("hidden");
        document.getElementById("user-info-text").innerText = `학번: ${studentId}님`;
        
        showToast(`${STUDENT_WHITELIST[studentId].name}님, 로그인되었습니다.`, "success");
        showScreen("screen-concerts");
    } else {
        // Failed login
        banner.classList.remove("hidden");
        document.getElementById("auth-error-msg").innerText = "학번 또는 비밀번호가 일치하지 않거나, 재학생 데이터에 존재하지 않습니다.";
        showToast("인증 실패. 화이트리스트 계정을 이용해주세요.", "error");
    }
});

document.getElementById("btn-logout").addEventListener("click", () => {
    // If logging out while holding a seat, clear hold
    if (state.tempHold) {
        rollbackTempHold();
    }
    state.currentUser = null;
    saveStateToLocalStorage();
    document.getElementById("main-header").classList.add("hidden");
    document.getElementById("input-student-id").value = "";
    document.getElementById("input-password").value = "";
    showScreen("screen-auth");
    showToast("로그아웃되었습니다.");
});

// --- 7. Concert Catalog Screen ---

function getRemainingSeats(concert) {
    let count = 0;
    let total = 0;
    for (const zone in concert.zones) {
        concert.zones[zone].forEach(seat => {
            total++;
            if (seat === null) count++;
        });
    }
    return { count, total };
}

function renderConcertList() {
    const container = document.getElementById("concert-list-container");
    container.innerHTML = "";
    
    state.concerts.forEach(c => {
        const { count, total } = getRemainingSeats(c);
        const isSoldOut = count === 0;
        
        const card = document.createElement("div");
        card.className = "concert-card glass";
        
        card.innerHTML = `
            <div class="concert-thumb">
                <span class="concert-tag">${c.id.toUpperCase()}</span>
                <div class="concert-lineup-preview">${c.lineup.split(",")[0]} 외</div>
            </div>
            <div class="concert-info">
                <span class="concert-date-badge">${c.date}</span>
                <h3>${c.title}</h3>
                <p class="concert-desc">출연 라인업: ${c.lineup}<br>장소: 녹지운동장 재학생존</p>
                <div class="concert-seats-summary">
                    <div class="summary-item">
                        <span class="lbl">잔여석 수</span>
                        <span class="val ${isSoldOut ? 'status-full' : 'status-available'}">${count} / ${total}</span>
                    </div>
                    <div class="summary-item">
                        <span class="lbl">구역 현황</span>
                        <span class="val" style="font-size: 0.85rem; font-weight: 500;">A, B, C, D 구역</span>
                    </div>
                </div>
            </div>
        `;
        
        card.addEventListener("click", () => {
            // Save selected concert ID
            state.selectedConcertId = c.id;
            // Clear current tempHold if selection changes
            if (state.tempHold && state.tempHold.concertId !== c.id) {
                rollbackTempHold();
            }
            showScreen("screen-seats");
        });
        
        container.appendChild(card);
    });
}

// --- 8. Seat Selection Screen & Timer Logic ---

let currentZone = "A";

document.getElementById("select-zone").addEventListener("change", (e) => {
    currentZone = e.target.value;
    renderSeatGrid();
});

document.getElementById("btn-back-to-concerts").addEventListener("click", () => {
    // Keep tempHold active if it is still running, but return to catalog
    showScreen("screen-concerts");
});

// Render the seat map N x M
function renderSeatGrid() {
    const concert = state.concerts.find(c => c.id === state.selectedConcertId);
    if (!concert) return;
    
    // Update labels in sidebar
    document.getElementById("seat-concert-date").innerText = concert.date;
    document.getElementById("seat-concert-title").innerText = concert.title;
    
    const seatGrid = document.getElementById("seat-grid");
    seatGrid.innerHTML = "";
    
    // Set grid columns structure dynamically
    seatGrid.style.gridTemplateColumns = `repeat(${concert.cols}, 1fr)`;
    
    const seats = concert.zones[currentZone];
    
    seats.forEach((holderId, idx) => {
        const seatBtn = document.createElement("button");
        seatBtn.className = "seat-cell";
        
        // Seat label (row letter + seat number)
        const rowLetter = String.fromCharCode(65 + Math.floor(idx / concert.cols)); // A, B, C...
        const seatNum = (idx % concert.cols) + 1;
        const seatLabel = `${rowLetter}${seatNum}`;
        seatBtn.innerText = seatLabel;
        seatBtn.setAttribute("data-index", idx);
        
        // Determine state
        const isMyTempHold = state.tempHold && 
                             state.tempHold.concertId === concert.id && 
                             state.tempHold.zone === currentZone && 
                             state.tempHold.seatIndex === idx;
        
        if (holderId !== null) {
            // Already occupied
            seatBtn.classList.add("occupied");
            seatBtn.disabled = true;
        } else if (isMyTempHold) {
            // Currently held by me
            seatBtn.classList.add("selected-by-me");
        } else {
            // Available
            seatBtn.classList.add("available");
        }
        
        // Seat click handler
        seatBtn.addEventListener("click", () => {
            handleSeatClick(concert.id, currentZone, idx, seatLabel);
        });
        
        seatGrid.appendChild(seatBtn);
    });
    
    updateSeatSelectionSummary();
}

function handleSeatClick(concertId, zone, idx, label) {
    const concert = state.concerts.find(c => c.id === concertId);
    const seatStatus = concert.zones[zone][idx];
    
    if (seatStatus !== null) {
        showToast("이미 예약된 좌석입니다.", "error");
        return;
    }
    
    // 1-ticket restriction: Check if student already has a reservation
    if (state.bookings[state.currentUser.studentId]) {
        showToast("이미 축제 티켓을 예약하셨습니다. (1인당 최대 1매)", "error");
        return;
    }
    
    // Check if clicking currently selected seat -> Toggle off
    if (state.tempHold && 
        state.tempHold.concertId === concertId && 
        state.tempHold.zone === zone && 
        state.tempHold.seatIndex === idx) {
        rollbackTempHold();
        return;
    }
    
    // If clicking a new seat, clear any old hold first
    if (state.tempHold) {
        rollbackTempHold();
    }
    
    // Create new temporary hold (3 minutes)
    const expiresAt = Date.now() + LOCK_DURATION_MS;
    state.tempHold = {
        concertId,
        zone,
        seatIndex: idx,
        expiresAt
    };
    saveStateToLocalStorage();
    
    // Start countdown timer
    startCountdown(expiresAt);
    
    showToast(`${zone}구역 ${label}번 좌석이 3분간 임시 선점되었습니다.`, "success");
    renderSeatGrid();
}

function updateSeatSelectionSummary() {
    const summary = document.getElementById("seat-selection-summary");
    const confirmBtn = document.getElementById("btn-confirm-booking");
    const cancelBtn = document.getElementById("btn-cancel-seat");
    
    if (state.tempHold) {
        const concert = state.concerts.find(c => c.id === state.tempHold.concertId);
        const rowLetter = String.fromCharCode(65 + Math.floor(state.tempHold.seatIndex / concert.cols));
        const seatNum = (state.tempHold.seatIndex % concert.cols) + 1;
        
        summary.innerHTML = `
            <div class="selected-seat-badge">
                <span>선택된 좌석: ${state.tempHold.zone}구역 ${rowLetter}${seatNum}번</span>
            </div>
        `;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
    } else {
        summary.innerHTML = `<span class="summary-placeholder">좌석을 선택해 주십시오. (1인 최대 1매 예매 가능)</span>`;
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
    }
}

// Timer functionality
function startCountdown(expiresAt) {
    const banner = document.getElementById("seat-timer-banner");
    const countdownEl = document.getElementById("countdown-timer");
    const progressEl = document.getElementById("timer-progress");
    
    banner.classList.remove("hidden");
    
    if (countdownInterval) clearInterval(countdownInterval);
    
    function tick() {
        const timeLeftMs = expiresAt - Date.now();
        if (timeLeftMs <= 0) {
            clearInterval(countdownInterval);
            banner.classList.add("hidden");
            rollbackTempHold();
            showToast("좌석 선점 유효시간(3분)이 만료되어 자동 취소되었습니다.", "error");
        } else {
            const minutes = Math.floor(timeLeftMs / 60000);
            const seconds = Math.floor((timeLeftMs % 60000) / 1000);
            countdownEl.innerText = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            
            // Progress bar mapping
            const percent = (timeLeftMs / LOCK_DURATION_MS) * 100;
            progressEl.style.width = `${percent}%`;
            
            // Pulse color at critical warning (under 30s)
            if (timeLeftMs < 30000) {
                progressEl.style.backgroundColor = "var(--color-occupied)";
                countdownEl.style.color = "var(--color-occupied)";
            } else {
                progressEl.style.backgroundColor = "var(--color-selected)";
                countdownEl.style.color = "var(--color-selected)";
            }
        }
    }
    
    tick(); // Run immediately once
    countdownInterval = setInterval(tick, 1000);
}

function rollbackTempHold() {
    if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
    }
    
    const banner = document.getElementById("seat-timer-banner");
    banner.classList.add("hidden");
    
    state.tempHold = null;
    saveStateToLocalStorage();
    
    renderSeatGrid();
    showToast("좌석 선점이 해제되었습니다.");
}

// Manually trigger timeout rollback for testing
document.getElementById("btn-force-expire-timer").addEventListener("click", () => {
    if (state.tempHold) {
        state.tempHold.expiresAt = Date.now() - 1000; // Force immediate expiration
        saveStateToLocalStorage();
        // The countdown tick will execute on next second, or we trigger it manually
        rollbackTempHold();
        showToast("선점 타이머 만료가 시뮬레이션되었습니다.", "error");
    }
});

document.getElementById("btn-cancel-seat").addEventListener("click", () => {
    rollbackTempHold();
});

// Final booking flow
document.getElementById("btn-confirm-booking").addEventListener("click", () => {
    if (!state.tempHold) return;
    
    const { concertId, zone, seatIndex } = state.tempHold;
    const concert = state.concerts.find(c => c.id === concertId);
    
    // Check if concurrency collision simulator is turned on
    const forceCollision = document.getElementById("toggle-sim-collision").checked;
    
    if (forceCollision) {
        // Concurrency Failure Scenario
        showCustomModal(
            "예약 실패 (좌석 선점 충돌)",
            "이미 다른 학생이 동일 좌석을 선점 완료하였습니다. 결제 처리가 중단됩니다. 다른 좌석을 선택해 주십시오.",
            () => {
                // Set this seat as booked by another simulated student
                concert.zones[zone][seatIndex] = "2026130999"; // Taken by other
                rollbackTempHold();
            }
        );
        return;
    }
    
    // Normal Success Scenario
    const rowLetter = String.fromCharCode(65 + Math.floor(seatIndex / concert.cols));
    const seatNum = (seatIndex % concert.cols) + 1;
    const seatLabel = `${rowLetter}${seatNum}`;
    
    // Formulate deterministic unique booking code
    const randCode = Math.random().toString(36).substr(2, 6).toUpperCase();
    const ticketUid = `KU-${concert.id.toUpperCase()}-${randCode}`;
    
    // Lock the seat definitively in the concert database
    concert.zones[zone][seatIndex] = state.currentUser.studentId;
    
    // Store ticket in user bookings database
    state.bookings[state.currentUser.studentId] = {
        studentId: state.currentUser.studentId,
        concertId,
        zone,
        seatIndex,
        seatLabel,
        ticketUid,
        concertTitle: concert.title,
        dateFull: concert.dateFull,
        timestamp: Date.now(),
        admitted: false,
        admittedAt: null
    };
    
    // Clear hold status
    state.tempHold = null;
    if (countdownInterval) clearInterval(countdownInterval);
    document.getElementById("seat-timer-banner").classList.add("hidden");
    
    saveStateToLocalStorage();
    
    showToast("티켓 예매가 완료되었습니다! 모바일 티켓이 생성되었습니다.", "success");
    showScreen("screen-ticket");
});

// --- 9. My Ticket Screen ---

function renderMyTicket() {
    const studentId = state.currentUser.studentId;
    const booking = state.bookings[studentId];
    
    const wrapper = document.querySelector(".ticket-wrapper");
    const actions = document.querySelector(".ticket-actions");
    
    if (!booking) {
        // No ticket found
        wrapper.innerHTML = `
            <div class="result-placeholder glass" style="padding: 60px 20px;">
                <div class="placeholder-icon">🎫</div>
                <p style="font-size: 1.1rem; font-weight: 600; color: white;">보유하신 모바일 티켓이 없습니다.</p>
                <p style="font-size: 0.85rem; margin-top: 5px;">공연 예매 탭에서 좌석을 예매해 주세요.</p>
            </div>
        `;
        actions.classList.add("hidden");
        return;
    }
    
    actions.classList.remove("hidden");
    
    // Update badge status based on ticket status
    let statusClass = "badge-success";
    let statusText = "예약 확정";
    
    if (booking.admitted) {
        statusClass = "badge-used";
        statusText = "입장 완료";
    }
    
    wrapper.innerHTML = `
        <div class="ticket-body glass">
            <div class="ticket-watermark"></div>
            <div class="ticket-header">
                <div class="ticket-logo">KOREA UNIVERSITY</div>
                <span id="ticket-status-badge" class="ticket-badge ${statusClass}">${statusText}</span>
            </div>
            
            <div class="ticket-divider-top"></div>

            <div class="ticket-details">
                <h3 id="ticket-concert-name">${booking.concertTitle}</h3>
                
                <div class="detail-grid">
                    <div class="detail-item">
                        <span class="label">예약자 학번</span>
                        <span id="ticket-student-id" class="value">${booking.studentId}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">공연 일자</span>
                        <span id="ticket-date" class="value">${booking.dateFull}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">구역</span>
                        <span id="ticket-zone" class="value">${booking.zone}구역</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">좌석 번호</span>
                        <span id="ticket-seat-no" class="value">${booking.seatLabel}</span>
                    </div>
                </div>
            </div>
            
            <div class="ticket-divider-bottom">
                <div class="notch left"></div>
                <div class="notch right"></div>
            </div>

            <div class="ticket-qr-area">
                <div class="qr-container-box">
                    <div id="ticket-qr-code" class="qr-code-svg"></div>
                    <div class="qr-scanning-line"></div>
                </div>
                <p class="qr-info">입장 관리자 스캔 확인용 고유 QR 코드</p>
                <div class="ticket-id-tag">티켓 고유 ID: <span id="ticket-uid">${booking.ticketUid}</span></div>
            </div>
        </div>
    `;
    
    // Draw SVG QR code deterministically
    document.getElementById("ticket-qr-code").innerHTML = generateQR(booking.ticketUid);
}

// Cancel reservation flow
document.getElementById("btn-cancel-reservation").addEventListener("click", () => {
    const studentId = state.currentUser.studentId;
    const booking = state.bookings[studentId];
    
    if (!booking) return;
    
    showCustomModal(
        "정말 예약을 취소하시겠습니까?",
        "예약을 취소하시면 즉시 좌석이 반환되어 다른 사람이 예약할 수 있게 됩니다. 대동제 기간 내 한정 수량(1매) 정책으로 인해 재예약이 제한될 수 있습니다.",
        () => {
            // Release seat from concert matrix
            const concert = state.concerts.find(c => c.id === booking.concertId);
            if (concert) {
                concert.zones[booking.zone][booking.seatIndex] = null;
            }
            
            // Delete booking card
            delete state.bookings[studentId];
            saveStateToLocalStorage();
            
            showToast("티켓 예약이 취소되었으며, 좌석이 정상 반환되었습니다.", "success");
            showScreen("screen-concerts");
        }
    );
});

document.getElementById("btn-go-to-booking").addEventListener("click", () => {
    showScreen("screen-concerts");
});

// --- 10. Staff/Admin Entry Verification Screen ---

let activeAdminTicket = null; // Currently searched/selected ticket in admin mode

function initAdminPanel() {
    updateAdminStats();
    populateAdminMockScanner();
    resetAdminResultView();
}

function updateAdminStats() {
    let totalBookings = 0;
    let admittedCount = 0;
    
    for (const studentId in state.bookings) {
        totalBookings++;
        if (state.bookings[studentId].admitted) {
            admittedCount++;
        }
    }
    
    document.getElementById("stat-total-bookings").innerText = totalBookings;
    document.getElementById("stat-admitted").innerText = admittedCount;
    document.getElementById("stat-pending").innerText = totalBookings - admittedCount;
}

function populateAdminMockScanner() {
    const select = document.getElementById("select-mock-qr");
    select.innerHTML = '<option value="">-- 현재 발권된 티켓 선택 --</option>';
    
    for (const studentId in state.bookings) {
        const b = state.bookings[studentId];
        const studentInfo = STUDENT_WHITELIST[studentId] ? STUDENT_WHITELIST[studentId].name : "외부예매자";
        const opt = document.createElement("option");
        opt.value = b.ticketUid;
        opt.innerText = `[${b.ticketUid}] ${b.studentId} (${studentInfo}) - ${b.zone}구역 ${b.seatLabel}`;
        select.appendChild(opt);
    }
}

function resetAdminResultView() {
    activeAdminTicket = null;
    document.getElementById("admin-result-empty").classList.remove("hidden");
    document.getElementById("admin-result-details").classList.add("hidden");
}

// Simulated scan via dropdown option change
document.getElementById("select-mock-qr").addEventListener("change", (e) => {
    const val = e.target.value;
    if (val) {
        loadTicketInAdmin(val);
    } else {
        resetAdminResultView();
    }
});

// Search ticket by Student ID
document.getElementById("btn-admin-search").addEventListener("click", () => {
    const studentId = document.getElementById("input-search-student-id").value.trim();
    if (!studentId) {
        showToast("학번을 입력해주세요.", "error");
        return;
    }
    
    const booking = state.bookings[studentId];
    if (booking) {
        loadTicketInAdmin(booking.ticketUid);
        document.getElementById("input-search-student-id").value = "";
    } else {
        // Look up failed
        resetAdminResultView();
        showToast("해당 학번으로 예약된 티켓 정보가 존재하지 않습니다.", "error");
    }
});

function loadTicketInAdmin(uid) {
    // Find ticket by UID
    let booking = null;
    for (const studentId in state.bookings) {
        if (state.bookings[studentId].ticketUid === uid) {
            booking = state.bookings[studentId];
            break;
        }
    }
    
    if (!booking) {
        showToast("유효하지 않거나 위조된 티켓 ID입니다.", "error");
        resetAdminResultView();
        return;
    }
    
    activeAdminTicket = booking;
    
    // Toggle result blocks
    document.getElementById("admin-result-empty").classList.add("hidden");
    document.getElementById("admin-result-details").classList.remove("hidden");
    
    // Fill values
    document.getElementById("admin-val-student-id").innerText = booking.studentId;
    document.getElementById("admin-val-concert").innerText = booking.concertTitle;
    document.getElementById("admin-val-seat").innerText = `${booking.zone}구역 ${booking.seatLabel}`;
    document.getElementById("admin-val-uid").innerText = booking.ticketUid;
    
    const banner = document.getElementById("admin-status-banner");
    const statusIcon = document.getElementById("admin-status-icon");
    const statusText = document.getElementById("admin-status-text");
    const statusBadge = document.getElementById("admin-val-status");
    const timeRow = document.getElementById("admin-admit-time-row");
    const admitBtn = document.getElementById("btn-admin-admit");
    
    banner.className = "status-banner"; // reset class
    
    if (booking.admitted) {
        // Already admitted! Danger alert
        banner.classList.add("used");
        statusIcon.innerText = "❌";
        statusText.innerText = "경고: 이미 사용완료된 티켓입니다!";
        statusBadge.innerText = "사용 완료";
        statusBadge.style.color = "var(--color-occupied)";
        statusBadge.style.backgroundColor = "rgba(244, 63, 94, 0.1)";
        
        timeRow.classList.remove("hidden");
        document.getElementById("admin-val-admit-time").innerText = booking.admittedAt;
        
        admitBtn.disabled = true;
        admitBtn.innerHTML = "<span>입장 승인 불가</span>";
        showToast("⚠️ 이미 스캔되어 사용 완료된 티켓입니다. 입장을 금지하십시오.", "error");
    } else {
        // Valid for entrance
        banner.classList.add("valid");
        statusIcon.innerText = "✅";
        statusText.innerText = "입장 가능 (유효한 티켓)";
        statusBadge.innerText = "대기 중";
        statusBadge.style.color = "var(--color-available)";
        statusBadge.style.backgroundColor = "rgba(16, 185, 129, 0.1)";
        
        timeRow.classList.add("hidden");
        
        admitBtn.disabled = false;
        admitBtn.innerHTML = "<span>입장 완료 처리</span>";
    }
}

// Admit ticket processing
document.getElementById("btn-admin-admit").addEventListener("click", () => {
    if (!activeAdminTicket) return;
    
    const studentId = activeAdminTicket.studentId;
    const booking = state.bookings[studentId];
    
    if (booking && !booking.admitted) {
        const now = new Date();
        const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        
        booking.admitted = true;
        booking.admittedAt = dateStr;
        
        saveStateToLocalStorage();
        showToast(`학번 ${studentId} 입장 처리가 완료되었습니다.`, "success");
        
        // Refresh admin views
        updateAdminStats();
        loadTicketInAdmin(booking.ticketUid);
    }
});


// --- 11. Header Navigation Bindings ---

document.getElementById("nav-btn-book").addEventListener("click", () => {
    if (state.currentUser) {
        showScreen("screen-concerts");
    }
});

document.getElementById("nav-btn-my").addEventListener("click", () => {
    if (state.currentUser) {
        showScreen("screen-ticket");
    }
});

document.getElementById("nav-btn-admin").addEventListener("click", () => {
    if (state.currentUser) {
        showScreen("screen-admin");
    }
});


// --- 12. Application Initialization Boot ---

window.addEventListener("DOMContentLoaded", () => {
    loadStateFromLocalStorage();
    
    // Check if user is logged in
    if (state.currentUser) {
        document.getElementById("main-header").classList.remove("hidden");
        document.getElementById("user-info-text").innerText = `학번: ${state.currentUser.studentId}님`;
        showScreen("screen-concerts");
    } else {
        showScreen("screen-auth");
    }
});
