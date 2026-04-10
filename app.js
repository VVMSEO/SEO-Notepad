import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { 
    getFirestore, 
    collection, 
    addDoc, 
    onSnapshot, 
    doc, 
    updateDoc, 
    deleteDoc, 
    serverTimestamp, 
    query, 
    where 
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { 
    getAuth, 
    signInWithPopup, 
    GoogleAuthProvider,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";

// Initialize Firebase
let app, db, auth;
try {
    app = initializeApp(firebaseConfig);
    db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    auth = getAuth(app);
} catch (error) {
    console.error("Firebase initialization error. Make sure you updated firebase-config.js", error);
}

// DOM Elements
const editor = document.getElementById('editor');
const markdownEditor = document.getElementById('markdown-editor');
const documentList = document.getElementById('document-list');
const searchInput = document.getElementById('search-input');
const newDocBtn = document.getElementById('new-doc-btn');
const emptyNewBtn = document.getElementById('empty-new-btn');
const saveStatus = document.getElementById('save-status');
const emptyState = document.getElementById('empty-state');
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');
const formatBtns = document.querySelectorAll('.format-btn[data-command]');
const modeToggle = document.getElementById('mode-toggle');
const menuToggle = document.getElementById('menu-toggle');
const sidebar = document.getElementById('sidebar');
const confirmModal = document.getElementById('confirm-modal');
const cancelDeleteBtn = document.getElementById('cancel-delete');
const confirmDeleteBtn = document.getElementById('confirm-delete');

// State
let currentDocId = null;
let documents = [];
let saveTimeout = null;
let docToDelete = null;
let isUserAuthenticated = false;

// Search State
let searchQuery = '';
let searchTimeout = null;

// Markdown State
let isMarkdownMode = false;
let turndownService = null;

// History State
let docHistory = [];
let historyIndex = -1;
let isRestoringHistory = false;
let historyTimeout = null;
const MAX_HISTORY = 50;

// Initialize Application
function init() {
    // Initialize Turndown
    if (window.TurndownService) {
        turndownService = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
    }

    if (!auth || firebaseConfig.apiKey === "YOUR_API_KEY") {
        saveStatus.textContent = "Setup Required";
        showSetupState("Please add your Firebase config to firebase-config.js");
        return;
    }

    onAuthStateChanged(auth, (user) => {
        if (user) {
            isUserAuthenticated = true;
            document.getElementById('login-btn').style.display = 'none';
            document.getElementById('logout-btn').style.display = 'block';
            loadDocuments();
        } else {
            isUserAuthenticated = false;
            document.getElementById('login-btn').style.display = 'block';
            document.getElementById('logout-btn').style.display = 'none';
            showSetupState("Please sign in to use the notepad.", true);
        }
    });

    setupEventListeners();
}

function handleLogin() {
    const provider = new GoogleAuthProvider();
    signInWithPopup(auth, provider).catch((error) => {
        console.error("Auth error:", error);
        updateSaveStatus('error', "Auth Error");
        if (error.code === 'auth/api-key-not-valid') {
            showSetupState("Invalid Firebase API Key. Please check your firebase-config.js");
        } else {
            showSetupState("Authentication error: " + error.message);
        }
    });
}

function handleLogout() {
    signOut(auth).then(() => {
        documents = [];
        currentDocId = null;
        editor.innerHTML = '';
        renderDocumentList();
    });
}

// Setup Event Listeners
function setupEventListeners() {
    // Editor input for autosave
    editor.addEventListener('input', handleEditorInput);
    editor.addEventListener('blur', saveCurrentDocument);
    
    markdownEditor.addEventListener('input', handleEditorInput);
    markdownEditor.addEventListener('blur', saveCurrentDocument);
    
    if (modeToggle) modeToggle.addEventListener('click', toggleMode);
    
    // History buttons
    if (undoBtn) undoBtn.addEventListener('click', undo);
    if (redoBtn) redoBtn.addEventListener('click', redo);
    
    // Formatting buttons
    formatBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            saveHistoryState(); // Save state before formatting
            
            const command = btn.dataset.command;
            const value = btn.dataset.value || null;
            document.execCommand(command, false, value);
            
            setTimeout(() => {
                saveHistoryState(); // Save state after formatting
                editor.focus();
                updateToolbarState();
                
                // Trigger autosave
                updateSaveStatus('saving', "Saving...");
                clearTimeout(saveTimeout);
                saveTimeout = setTimeout(saveCurrentDocument, 1500);
            }, 0);
        });
    });

    // Update toolbar state on click/keyup in editor
    editor.addEventListener('keyup', updateToolbarState);
    editor.addEventListener('mouseup', updateToolbarState);

    // New Document buttons
    newDocBtn.addEventListener('click', createNewDocument);
    emptyNewBtn.addEventListener('click', createNewDocument);

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.key === 'n') {
            e.preventDefault();
            createNewDocument();
        } else if (e.ctrlKey && e.key.toLowerCase() === 'y') {
            e.preventDefault();
            redo();
        } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            redo();
        } else if (e.ctrlKey && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            undo();
        }
    });

    // Mobile menu toggle
    menuToggle.addEventListener('click', () => {
        sidebar.classList.toggle('open');
    });

    // Close sidebar when clicking outside on mobile
    document.addEventListener('click', (e) => {
        if (window.innerWidth <= 768 && 
            !sidebar.contains(e.target) && 
            e.target !== menuToggle) {
            sidebar.classList.remove('open');
        }
    });

    // Modal events
    cancelDeleteBtn.addEventListener('click', closeDeleteModal);
    confirmDeleteBtn.addEventListener('click', executeDelete);
    
    // Auth events
    const loginBtn = document.getElementById('login-btn');
    const logoutBtn = document.getElementById('logout-btn');
    if (loginBtn) loginBtn.addEventListener('click', handleLogin);
    if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);
    
    // Search event (debounced)
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                searchQuery = e.target.value.toLowerCase();
                renderDocumentList();
            }, 300);
        });
    }
}

// Load Documents from Firestore
function loadDocuments() {
    if (!auth.currentUser) return;
    
    // Query only documents belonging to the current user
    // This satisfies the Firestore security rules
    const q = query(
        collection(db, "documents"), 
        where("userId", "==", auth.currentUser.uid)
    );
    
    onSnapshot(q, (snapshot) => {
        documents = [];
        snapshot.forEach((doc) => {
            documents.push({ id: doc.id, ...doc.data() });
        });
        
        // Sort client-side to avoid needing a Firestore composite index
        // (which would require manual setup in the Firebase Console)
        documents.sort((a, b) => {
            const timeA = a.createdAt && a.createdAt.toDate ? a.createdAt.toDate().getTime() : Date.now();
            const timeB = b.createdAt && b.createdAt.toDate ? b.createdAt.toDate().getTime() : Date.now();
            return timeB - timeA;
        });
        
        renderDocumentList();
        
        // Handle empty state
        if (documents.length === 0) {
            showEmptyState();
        } else {
            hideEmptyState();
            // If no document is selected, select the first one
            if (!currentDocId && documents.length > 0) {
                selectDocument(documents[0].id);
            } else if (currentDocId && !documents.find(d => d.id === currentDocId)) {
                // If current document was deleted by another client
                selectDocument(documents[0].id);
            }
        }
    }, (error) => {
        console.error("Error fetching documents:", error);
        if (error.code === 'permission-denied') {
            updateSaveStatus('error', "Permission Denied (Check Firestore Rules)");
        }
    });
}

// Render Document List in Sidebar
function renderDocumentList() {
    documentList.innerHTML = '';
    
    const filteredDocs = documents.filter(doc => {
        const title = (doc.title || 'Untitled').toLowerCase();
        return title.includes(searchQuery);
    });
    
    if (filteredDocs.length === 0 && documents.length > 0) {
        const noResults = document.createElement('div');
        noResults.style.padding = '16px';
        noResults.style.color = 'var(--text-secondary)';
        noResults.style.textAlign = 'center';
        noResults.style.fontSize = '0.875rem';
        noResults.textContent = 'No notes found';
        documentList.appendChild(noResults);
        return;
    }
    
    filteredDocs.forEach(doc => {
        const docEl = document.createElement('div');
        docEl.className = `doc-item ${doc.id === currentDocId ? 'active' : ''}`;
        docEl.onclick = () => selectDocument(doc.id);
        
        const infoEl = document.createElement('div');
        infoEl.className = 'doc-info';
        
        const titleEl = document.createElement('div');
        titleEl.className = 'doc-title';
        titleEl.textContent = doc.title || 'Untitled';
        
        const dateEl = document.createElement('div');
        dateEl.className = 'doc-date';
        dateEl.textContent = formatDate(doc.createdAt);
        
        infoEl.appendChild(titleEl);
        infoEl.appendChild(dateEl);
        
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'delete-btn';
        deleteBtn.innerHTML = '🗑️';
        deleteBtn.title = 'Delete Document';
        deleteBtn.onclick = (e) => {
            e.stopPropagation();
            openDeleteModal(doc.id);
        };
        
        docEl.appendChild(infoEl);
        docEl.appendChild(deleteBtn);
        
        documentList.appendChild(docEl);
    });
}

// Select a Document
function selectDocument(id) {
    if (currentDocId === id) return;
    
    // Save current before switching
    if (currentDocId) {
        saveCurrentDocument();
    }
    
    currentDocId = id;
    const doc = documents.find(d => d.id === id);
    
    if (doc) {
        if (isMarkdownMode && turndownService) {
            markdownEditor.value = turndownService.turndown(doc.content || '');
            editor.innerHTML = doc.content || ''; // Keep synced
        } else {
            editor.innerHTML = doc.content || '';
        }
        
        initHistory(doc.content || '');
        updateSaveStatus('default', `Last edited: ${formatDate(doc.updatedAt || doc.createdAt)}`);
        
        // Update active class in list
        document.querySelectorAll('.doc-item').forEach(el => {
            el.classList.remove('active');
        });
        
        // Find and add active class (re-rendering is also fine, but this is faster)
        renderDocumentList();
        
        // Close sidebar on mobile after selection
        if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
        }
        
        hideEmptyState();
        editor.focus();
    }
}

// Create New Document
async function createNewDocument() {
    if (!isUserAuthenticated) return;
    
    // Save current before creating new
    if (currentDocId) {
        saveCurrentDocument();
    }
    
    updateSaveStatus('saving', "Creating...");
    
    try {
        const newDoc = {
            title: "Untitled",
            content: "",
            userId: auth.currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        };
        
        const docRef = await addDoc(collection(db, "documents"), newDoc);
        
        // The onSnapshot listener will pick this up and add it to the list
        // We just need to select it
        currentDocId = docRef.id;
        editor.innerHTML = '';
        markdownEditor.value = '';
        initHistory('');
        
        hideEmptyState();
        if (isMarkdownMode) markdownEditor.focus();
        else editor.focus();
        
        updateSaveStatus('saved', "Saved");
        
        // Close sidebar on mobile
        if (window.innerWidth <= 768) {
            sidebar.classList.remove('open');
        }
    } catch (error) {
        console.error("Error creating document:", error);
        updateSaveStatus('error', "Error creating document");
    }
}

// Handle Editor Input (Debounced Save)
function handleEditorInput() {
    updateSaveStatus('saving', "Saving...");
    
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        saveCurrentDocument();
    }, 1500);

    if (!isRestoringHistory) {
        clearTimeout(historyTimeout);
        historyTimeout = setTimeout(saveHistoryState, 400);
    }
}

// Save Current Document
async function saveCurrentDocument() {
    if (!currentDocId || !isUserAuthenticated) return;
    
    let content = '';
    if (isMarkdownMode && window.marked) {
        content = marked.parse(markdownEditor.value);
        editor.innerHTML = content; // Keep rich text synced for history/extractTitle
    } else {
        content = editor.innerHTML;
    }
    
    const title = extractTitle(content);
    
    try {
        const docRef = doc(db, "documents", currentDocId);
        await updateDoc(docRef, {
            title: title,
            content: content,
            updatedAt: serverTimestamp()
        });
        
        const now = new Date();
        updateSaveStatus('saved', `Saved ${formatDate(now)}`);
    } catch (error) {
        console.error("Error saving document:", error);
        updateSaveStatus('error', "Error saving");
    }
}

// Extract Title from Content (first line of text)
function extractTitle(htmlContent) {
    // Create a temporary element to strip HTML tags
    const temp = document.createElement('div');
    temp.innerHTML = htmlContent;
    
    // Get text content and split by newlines
    const text = temp.textContent || temp.innerText || "";
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    
    if (lines.length > 0) {
        // Return first line, truncated if too long
        const title = lines[0];
        return title.length > 50 ? title.substring(0, 50) + '...' : title;
    }
    
    return "Untitled";
}

// Delete Modal Logic
function openDeleteModal(id) {
    docToDelete = id;
    confirmModal.classList.add('show');
}

function closeDeleteModal() {
    docToDelete = null;
    confirmModal.classList.remove('show');
}

async function executeDelete() {
    if (!docToDelete || !isUserAuthenticated) return;
    
    try {
        await deleteDoc(doc(db, "documents", docToDelete));
        
        if (currentDocId === docToDelete) {
            currentDocId = null;
            editor.innerHTML = '';
            markdownEditor.value = '';
            
            // Select another document if available
            const remainingDocs = documents.filter(d => d.id !== docToDelete);
            if (remainingDocs.length > 0) {
                selectDocument(remainingDocs[0].id);
            } else {
                showEmptyState();
            }
        }
        
        closeDeleteModal();
    } catch (error) {
        console.error("Error deleting document:", error);
        alert("Failed to delete document.");
        closeDeleteModal();
    }
}

// Update Toolbar Button States
function updateToolbarState() {
    if (isMarkdownMode) return;
    
    formatBtns.forEach(btn => {
        const command = btn.dataset.command;
        if (command && command !== 'formatBlock' && command !== 'removeFormat') {
            if (document.queryCommandState(command)) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        }
    });
}

// UI Helpers
function showSetupState(message, isLogin = false) {
    editor.style.display = 'none';
    markdownEditor.style.display = 'none';
    document.querySelector('.toolbar').style.display = 'none';
    
    const p = emptyState.querySelector('p');
    if (p) {
        if (isLogin) {
            p.innerHTML = `<span style="color: var(--primary-color); font-weight: 500;">Welcome to Notepad</span><br><br>${message}`;
        } else {
            p.innerHTML = `<span style="color: var(--danger-color); font-weight: 500;">Setup Required</span><br><br>${message}<br><br>See README.md for instructions.`;
        }
    }
    
    const btn = document.getElementById('empty-new-btn');
    if (btn) btn.style.display = 'none';
    
    emptyState.style.display = 'block';
}

function showEmptyState() {
    editor.style.display = 'none';
    markdownEditor.style.display = 'none';
    document.querySelector('.toolbar').style.display = 'none';
    
    const p = emptyState.querySelector('p');
    if (p) {
        p.innerHTML = 'Create your first note';
    }
    
    const btn = document.getElementById('empty-new-btn');
    if (btn) btn.style.display = 'inline-block';
    
    emptyState.style.display = 'block';
    updateSaveStatus('default', '');
}

function hideEmptyState() {
    if (isMarkdownMode) {
        markdownEditor.style.display = 'block';
        editor.style.display = 'none';
    } else {
        editor.style.display = 'block';
        markdownEditor.style.display = 'none';
    }
    document.querySelector('.toolbar').style.display = 'flex';
    emptyState.style.display = 'none';
}

function updateSaveStatus(state, message) {
    if (!message) {
        saveStatus.innerHTML = '';
        saveStatus.className = 'save-status';
        return;
    }
    
    saveStatus.className = `save-status ${state}`;
    let icon = '';
    if (state === 'saving') icon = '<span class="icon-spin">↻</span>';
    else if (state === 'saved') icon = '<span>✓</span>';
    else if (state === 'error') icon = '<span>⚠️</span>';
    
    saveStatus.innerHTML = `${icon} <span>${message}</span>`;
}

// Format Date (DD.MM.YYYY HH:MM)
function formatDate(timestamp) {
    if (!timestamp) return '';
    
    // Handle Firebase Timestamp or JS Date
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    
    return `${day}.${month}.${year} ${hours}:${minutes}`;
}

// --- Command History Pattern ---

function initHistory(initialContent) {
    docHistory = [initialContent];
    historyIndex = 0;
    updateHistoryButtons();
}

function saveHistoryState() {
    if (isRestoringHistory) return;
    
    let content = '';
    if (isMarkdownMode && window.marked) {
        content = marked.parse(markdownEditor.value);
    } else {
        content = editor.innerHTML;
    }
    
    if (docHistory[historyIndex] === content) return;

    if (historyIndex < docHistory.length - 1) {
        docHistory = docHistory.slice(0, historyIndex + 1);
    }

    docHistory.push(content);
    if (docHistory.length > MAX_HISTORY) {
        docHistory.shift();
    } else {
        historyIndex++;
    }
    updateHistoryButtons();
}

function undo() {
    if (historyIndex > 0) {
        isRestoringHistory = true;
        historyIndex--;
        const html = docHistory[historyIndex];
        
        if (isMarkdownMode && turndownService) {
            markdownEditor.value = turndownService.turndown(html);
            editor.innerHTML = html;
        } else {
            editor.innerHTML = html;
        }
        
        isRestoringHistory = false;
        updateHistoryButtons();
        
        updateSaveStatus('saving', "Saving...");
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(saveCurrentDocument, 1500);
    }
}

function redo() {
    if (historyIndex < docHistory.length - 1) {
        isRestoringHistory = true;
        historyIndex++;
        const html = docHistory[historyIndex];
        
        if (isMarkdownMode && turndownService) {
            markdownEditor.value = turndownService.turndown(html);
            editor.innerHTML = html;
        } else {
            editor.innerHTML = html;
        }
        
        isRestoringHistory = false;
        updateHistoryButtons();
        
        updateSaveStatus('saving', "Saving...");
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(saveCurrentDocument, 1500);
    }
}

function updateHistoryButtons() {
    if (undoBtn) {
        undoBtn.disabled = historyIndex <= 0;
        undoBtn.style.opacity = historyIndex <= 0 ? '0.5' : '1';
        undoBtn.style.cursor = historyIndex <= 0 ? 'default' : 'pointer';
    }
    if (redoBtn) {
        redoBtn.disabled = historyIndex >= docHistory.length - 1;
        redoBtn.style.opacity = historyIndex >= docHistory.length - 1 ? '0.5' : '1';
        redoBtn.style.cursor = historyIndex >= docHistory.length - 1 ? 'default' : 'pointer';
    }
}

// Start app
document.addEventListener('DOMContentLoaded', init);

// Markdown Toggle Logic
function toggleMode() {
    isMarkdownMode = !isMarkdownMode;
    
    if (isMarkdownMode) {
        // Switch to Markdown
        if (turndownService) {
            const html = editor.innerHTML;
            markdownEditor.value = turndownService.turndown(html);
        }
        
        editor.style.display = 'none';
        markdownEditor.style.display = 'block';
        modeToggle.innerHTML = '⬇️ Markdown';
        modeToggle.classList.add('active');
        
        // Disable format buttons
        formatBtns.forEach(btn => {
            btn.disabled = true;
            btn.style.opacity = '0.5';
            btn.style.cursor = 'not-allowed';
        });
        
        markdownEditor.focus();
    } else {
        // Switch to Rich Text
        if (window.marked) {
            const markdown = markdownEditor.value;
            editor.innerHTML = marked.parse(markdown);
        }
        
        markdownEditor.style.display = 'none';
        editor.style.display = 'block';
        modeToggle.innerHTML = '📝 Rich Text';
        modeToggle.classList.remove('active');
        
        // Enable format buttons
        formatBtns.forEach(btn => {
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.cursor = 'pointer';
        });
        
        editor.focus();
    }
}
