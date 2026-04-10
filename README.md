# Online Notepad

A modern, full-stack web application analogous to Windows Notepad, featuring autosave, rich text formatting, and a Firebase backend.

## Features

- **Rich Text Editing**: Bold, italic, underline, headings, lists, and more.
- **Autosave**: Automatically saves your work 1.5 seconds after you stop typing.
- **Document Management**: Create, view, and delete multiple notes.
- **Responsive Design**: Works seamlessly on desktop and mobile devices.
- **Serverless Backend**: Powered by Firebase Firestore and Anonymous Authentication.

## Tech Stack

- **Frontend**: HTML5, CSS3, Vanilla JavaScript (No frameworks)
- **Backend**: Firebase (Firestore, Auth)
- **Deployment**: GitHub Pages (via GitHub Actions)

## Setup Instructions

### 1. Create a Firebase Project

1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add project** and follow the prompts to create a new project.
3. Once created, click the **Web** icon (`</>`) to add a web app to your project.
4. Register the app (you can name it "Notepad").
5. Copy the `firebaseConfig` object provided in the setup instructions.

### 2. Enable Firebase Authentication

1. In the Firebase Console, go to **Build** > **Authentication**.
2. Click **Get Started**.
3. Go to the **Sign-in method** tab.
4. Enable **Anonymous** authentication and save.

### 3. Enable Cloud Firestore

1. In the Firebase Console, go to **Build** > **Firestore Database**.
2. Click **Create database**.
3. Start in **Test mode** (for development) or **Production mode**.
4. Choose a location and click **Enable**.
5. Go to the **Rules** tab and update the security rules to allow authenticated users to read and write:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /documents/{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

### 4. Configure the Application

1. Clone or fork this repository.
2. Open `firebase-config.js`.
3. Replace the placeholder `firebaseConfig` with the one you copied from the Firebase Console:

```javascript
export const firebaseConfig = {
    apiKey: "YOUR_API_KEY",
    authDomain: "YOUR_PROJECT.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT.appspot.com",
    messagingSenderId: "YOUR_SENDER_ID",
    appId: "YOUR_APP_ID"
};
```

### 5. Local Development

Since this is a pure static site, you can run it using any local web server. For example, using Python:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

### 6. Deploy to GitHub Pages

This repository includes a GitHub Actions workflow that automatically deploys the `main` branch to GitHub Pages.

1. Push your code (including the updated `firebase-config.js`) to your GitHub repository.
2. Go to your repository **Settings** > **Pages**.
3. Under **Build and deployment**, ensure the source is set to **GitHub Actions**.
4. The `.github/workflows/deploy.yml` workflow will automatically run and deploy your site.
5. Once complete, your site will be available at `https://<your-username>.github.io/<repository-name>/`.
