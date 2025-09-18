/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { GoogleGenAI, Modality } from '@google/genai';

// --- DOM Elements ---
const chatContainer = document.getElementById('chat-container') as HTMLElement;
const chatForm = document.getElementById('chat-form') as HTMLFormElement;
const promptInput = document.getElementById('prompt-input') as HTMLTextAreaElement;
const sendButton = document.getElementById('send-btn') as HTMLButtonElement;
const uploadButton = document.getElementById('upload-btn') as HTMLButtonElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const imagePreviewContainer = document.getElementById('image-preview-container') as HTMLElement;
const menuButton = document.getElementById('menu-btn') as HTMLButtonElement;
const sidebar = document.getElementById('sidebar') as HTMLElement;
const mainContent = document.getElementById('main-content') as HTMLElement;
const newChatButton = document.getElementById('new-chat-btn') as HTMLButtonElement;
const chatHistoryContainer = document.getElementById('chat-history') as HTMLElement;

// --- State Management ---
let ai: GoogleGenAI;
let currentChatId: string | null = null;
let conversationHistory: { id: string, role: string, parts: any[] }[] = [];
let uploadedFiles: { file: File, base64: string, mimeType: string }[] = [];
let regenerationContext: { base64: string, mimeType: string } | null = null;
let chatHistories: { [key: string]: { id: string, role: string, parts: any[] }[] } = {};

// --- Helper Functions ---
const fileToBase64 = (file: File): Promise<{ base64: string, mimeType: string }> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result as string;
            const base64 = result.split(',')[1];
            resolve({ base64, mimeType: file.type });
        };
        reader.onerror = error => reject(error);
        reader.readAsDataURL(file);
    });
};

const renderMessage = (role: 'user' | 'model' | 'system', content: { text?: string; images?: { src: string; base64: string; mimeType: string }[] }) => {
    const messageWrapper = document.createElement('div');
    messageWrapper.className = `message-wrapper ${role}-wrapper`;

    const messageElement = document.createElement('div');
    messageElement.className = `message ${role}`;

    if (content.text) {
        const textElement = document.createElement('p');
        textElement.textContent = content.text;
        messageElement.appendChild(textElement);
    }

    if (content.images && content.images.length > 0) {
        const imageGrid = document.createElement('div');
        imageGrid.className = 'image-grid';
        content.images.forEach(img => {
            const imgContainer = document.createElement('div');
            imgContainer.className = 'generated-image-container';

            const imageElement = document.createElement('img');
            imageElement.src = img.src;
            imageElement.alt = 'Generated image';
            imgContainer.appendChild(imageElement);
            
            if (role === 'model') {
                const buttonContainer = document.createElement('div');
                buttonContainer.className = 'image-actions';

                const downloadBtn = document.createElement('button');
                downloadBtn.textContent = 'Download';
                downloadBtn.className = 'image-action-btn';
                downloadBtn.onclick = () => {
                    const a = document.createElement('a');
                    a.href = img.src;
                    a.download = `generated_image_${Date.now()}.png`;
                    a.click();
                };

                const regenerateBtn = document.createElement('button');
                regenerateBtn.textContent = 'Regenerate';
                regenerateBtn.className = 'image-action-btn';
                regenerateBtn.onclick = () => {
                    regenerationContext = { base64: img.base64, mimeType: img.mimeType };
                    promptInput.focus();
                    promptInput.placeholder = "Describe how to change this image...";
                };

                buttonContainer.appendChild(downloadBtn);
                buttonContainer.appendChild(regenerateBtn);
                imgContainer.appendChild(buttonContainer);
            }
            imageGrid.appendChild(imgContainer);
        });
        messageElement.appendChild(imageGrid);
    }

    messageWrapper.appendChild(messageElement);
    chatContainer.appendChild(messageWrapper);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return messageElement;
};

const showLoadingIndicator = () => {
    const existingIndicator = chatContainer.querySelector('.loading-indicator');
    if (existingIndicator) return existingIndicator;
    
    const wrapper = document.createElement('div');
    wrapper.className = 'message-wrapper model-wrapper loading-indicator';
    const indicator = document.createElement('div');
    indicator.className = 'message model';
    indicator.innerHTML = '<div class="typing-indicator"></div>';
    wrapper.appendChild(indicator);
    chatContainer.appendChild(wrapper);
    chatContainer.scrollTop = chatContainer.scrollHeight;
    return wrapper;
};

const removeLoadingIndicator = () => {
    const indicator = chatContainer.querySelector('.loading-indicator');
    if (indicator) {
        indicator.remove();
    }
};

const updateImagePreviews = () => {
    imagePreviewContainer.innerHTML = '';
    uploadedFiles.forEach((fileInfo, index) => {
        const preview = document.createElement('div');
        preview.className = 'image-preview';
        const img = document.createElement('img');
        img.src = `data:${fileInfo.mimeType};base64,${fileInfo.base64}`;
        const removeBtn = document.createElement('button');
        removeBtn.textContent = '×';
        removeBtn.onclick = () => {
            uploadedFiles.splice(index, 1);
            updateImagePreviews();
        };
        preview.appendChild(img);
        preview.appendChild(removeBtn);
        imagePreviewContainer.appendChild(preview);
    });
};

const adjustTextareaHeight = () => {
    promptInput.style.height = 'auto';
    promptInput.style.height = `${promptInput.scrollHeight}px`;
};

// --- Local Storage & History Management ---
const saveChatHistories = () => {
    localStorage.setItem('chatHistories', JSON.stringify(chatHistories));
};

const loadChatHistories = () => {
    const stored = localStorage.getItem('chatHistories');
    chatHistories = stored ? JSON.parse(stored) : {};
};

const saveCurrentChat = () => {
    if (currentChatId && conversationHistory.length > 0) {
        chatHistories[currentChatId] = conversationHistory;
        saveChatHistories();
    }
};

const renderChatHistoryList = () => {
    chatHistoryContainer.innerHTML = '';
    Object.keys(chatHistories).forEach(id => {
        const historyItem = document.createElement('a');
        historyItem.href = '#';
        historyItem.className = `history-item ${id === currentChatId ? 'active' : ''}`;
        const firstUserMessage = chatHistories[id].find(msg => msg.role === 'user');
        const previewText = firstUserMessage?.parts[0]?.text || 'Image Prompt';
        historyItem.textContent = previewText.substring(0, 30) + (previewText.length > 30 ? '...' : '');
        historyItem.onclick = (e) => {
            e.preventDefault();
            loadChat(id);
        };
        chatHistoryContainer.appendChild(historyItem);
    });
};

const loadChat = (id: string) => {
    saveCurrentChat(); // Save the current chat before switching
    currentChatId = id;
    conversationHistory = chatHistories[id] || [];
    chatContainer.innerHTML = '';
    conversationHistory.forEach(message => {
        const content: { text?: string, images?: any[] } = {};
        const textPart = message.parts.find(p => p.text);
        if (textPart) content.text = textPart.text;
        
        const imageParts = message.parts.filter(p => p.inlineData);
        if (imageParts.length > 0) {
            content.images = imageParts.map(p => ({
                src: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`,
                base64: p.inlineData.data,
                mimeType: p.inlineData.mimeType,
            }));
        }
        renderMessage(message.role as 'user' | 'model', content);
    });
    renderChatHistoryList();
};

const startNewChat = () => {
    saveCurrentChat();
    currentChatId = `chat_${Date.now()}`;
    conversationHistory = [];
    chatContainer.innerHTML = '';
    renderChatHistoryList(); // Will add the new (empty) chat when it's saved
    const activeItem = chatHistoryContainer.querySelector('.active');
    if (activeItem) activeItem.classList.remove('active');
};


// --- API Interaction ---
const generateContent = async () => {
    const promptText = promptInput.value.trim();

    if (!promptText && uploadedFiles.length === 0 && !regenerationContext) {
        return;
    }

    sendButton.disabled = true;
    promptInput.value = '';
    adjustTextareaHeight();
    
    // 1. Prepare user message and render it
    const userParts: any[] = [];
    const displayImages: {src: string, base64: string, mimeType: string}[] = [];

    if (promptText) {
        userParts.push({ text: promptText });
    }
    
    // Add uploaded files to the message
    uploadedFiles.forEach(fileInfo => {
        userParts.push({
            inlineData: { data: fileInfo.base64, mimeType: fileInfo.mimeType }
        });
        displayImages.push({ src: `data:${fileInfo.mimeType};base64,${fileInfo.base64}`, ...fileInfo });
    });

    renderMessage('user', { text: promptText, images: displayImages });
    conversationHistory.push({ id: `msg_${Date.now()}`, role: 'user', parts: userParts });

    // Clear UI state for next message
    uploadedFiles = [];
    updateImagePreviews();
    promptInput.placeholder = "Type a message or upload an image...";

    // 2. Show loading and prepare API call
    const loadingIndicator = showLoadingIndicator();
    let modelName: string;
    const requestParts: any[] = [];
    const config: any = {};

    // Determine model and configuration
    const hasImages = userParts.some(p => p.inlineData) || regenerationContext;
    
    if (hasImages) {
        modelName = 'gemini-2.5-flash-image-preview';
        config.responseModalities = [Modality.IMAGE, Modality.TEXT];

        // Add regeneration context if it exists
        if (regenerationContext) {
            requestParts.push({
                inlineData: { data: regenerationContext.base64, mimeType: regenerationContext.mimeType }
            });
            // Reset context after using it
            regenerationContext = null; 
        }
        requestParts.push(...userParts);
    } else {
        // Text-only image generation
        modelName = 'imagen-4.0-generate-001';
        config.numberOfImages = 1;
        config.outputMimeType = 'image/png';
    }

    try {
        let response;
        if (modelName === 'imagen-4.0-generate-001') {
            response = await ai.models.generateImages({
                model: modelName,
                prompt: promptText,
                config,
            });
        } else {
            response = await ai.models.generateContent({
                model: modelName,
                contents: { parts: requestParts },
                config,
            });
        }
        
        removeLoadingIndicator();

        // 3. Process and render model response
        const modelResponseParts: any[] = [];
        const modelDisplayContent: { text?: string, images: {src: string, base64: string, mimeType: string}[] } = { images: [] };

        if ('generatedImages' in response) { // Imagen response
            response.generatedImages.forEach(img => {
                const base64 = img.image.imageBytes;
                const mimeType = img.image.mimeType || 'image/png';
                modelDisplayContent.images.push({
                    src: `data:${mimeType};base64,${base64}`,
                    base64: base64,
                    mimeType: mimeType,
                });
                modelResponseParts.push({
                    inlineData: { data: base64, mimeType: mimeType }
                });
            });
        } else if ('candidates' in response && response.candidates) { // Gemini multimodal response
            for (const part of response.candidates[0].content.parts) {
                if (part.text) {
                    modelDisplayContent.text = (modelDisplayContent.text || "") + part.text;
                    modelResponseParts.push({ text: part.text });
                } else if (part.inlineData) {
                    const { data, mimeType } = part.inlineData;
                    modelDisplayContent.images.push({
                        src: `data:${mimeType};base64,${data}`,
                        base64: data,
                        mimeType: mimeType,
                    });
                    modelResponseParts.push({ inlineData: { data, mimeType }});
                }
            }
        }
        
        if (modelResponseParts.length > 0) {
            renderMessage('model', modelDisplayContent);
            conversationHistory.push({ id: `msg_${Date.now()}`, role: 'model', parts: modelResponseParts });
            saveCurrentChat();
            if (!chatHistories[currentChatId!]) { // First message in a new chat
                renderChatHistoryList();
            }
        } else {
            renderMessage('system', { text: "I couldn't generate a response. Please try again." });
        }
    } catch (error) {
        console.error('API Error:', error);
        removeLoadingIndicator();
        renderMessage('system', { text: 'An error occurred. Please check the console for details.' });
    } finally {
        sendButton.disabled = false;
    }
};


// --- Event Listeners ---
chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    generateContent();
});

promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        generateContent();
    }
});

promptInput.addEventListener('input', adjustTextareaHeight);

uploadButton.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files || []);
    for (const file of files) {
        const { base64, mimeType } = await fileToBase64(file);
        uploadedFiles.push({ file, base64, mimeType });
    }
    updateImagePreviews();
    fileInput.value = ''; // Allow re-uploading the same file
});

menuButton.addEventListener('click', () => {
    sidebar.classList.toggle('open');
    mainContent.classList.toggle('sidebar-open');
});

newChatButton.addEventListener('click', startNewChat);

// --- Initialization ---
const initializeApp = () => {
    try {
        ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
        loadChatHistories();
        const chatIds = Object.keys(chatHistories);
        if (chatIds.length > 0) {
            loadChat(chatIds[chatIds.length - 1]); // Load the most recent chat
        } else {
            startNewChat();
        }
        adjustTextareaHeight();
    } catch (e) {
        console.error(e);
        renderMessage('system', { text: 'Error: Could not initialize the application. Is the API key set correctly?' });
    }
};

initializeApp();