# FinIntel – Financial Fraud Prevention & Intelligence Platform

**An integrated platform to help citizens identify suspicious financial activities, report cyber fraud, and support authorised investigators in analysing financial crime.**

## About the Project

FinIntel is a web-based Financial Intelligence and Fraud Prevention Platform developed to address the growing risks associated with fraudulent digital transactions.

The platform brings citizens, financial fraud investigators, and administrators together through a unified system. It supports preventive screening before transactions, structured fraud reporting, case investigation, and intelligence-driven analysis of reported financial identifiers.

FinIntel aims to make digital financial interactions safer while improving transparency, investigation workflows, and communication between citizens and authorised investigators.

## Problem Statement

**Problem Statement No. 12 – Cyber Fraud: Beware of Fraudulent Digital Transactions**

The increasing use of digital payment systems has created opportunities for cybercriminals to exploit individuals through fraudulent UPI identifiers, phishing links, malicious QR codes, and other deceptive financial activities.

Citizens often lack accessible tools to verify suspicious payment details, while investigating reported incidents and identifying recurring patterns can be challenging.

FinIntel addresses these challenges through an integrated prevention, reporting, and investigation platform.

## Key Features

### 1. Citizen Portal

Provides citizens with tools to protect themselves and report suspicious financial activities.

- Citizen registration and secure authentication.
- Personal dashboard and profile management.
- Financial fraud reporting.
- Evidence submission.
- Report tracking and investigation status updates.
- Victim assistance resources.
- Email notifications for important case-status changes.

### 2. Fraud Prevention Centre

Allows citizens to screen suspicious financial information before proceeding with transactions.

**UPI & Identifier Checker**
- Screen UPI IDs and supported identifiers.
- Search available FinIntel fraud reports.
- Display matching report counts and status summaries.
- Present relevant precautions and warning signs.

**Fraudulent Link Checker**
- Screen submitted website URLs.
- Identify available reported associations.
- Detect supported basic URL warning patterns.
- Display screening results and safety recommendations.

**QR Code Safety Checker**
- Upload QR-code images or manually enter decoded QR contents.
- Examine supported URL and payment information.
- Screen supported identifiers against available fraud reports.
- Display results through the shared Risk Analysis Results page.

### 3. Analyst Workspace

Provides authorised investigators with tools to manage and investigate reported financial fraud cases.

- Analyst authentication and role-based access.
- Investigation dashboard.
- Investigation queue and case management.
- Case details and evidence review.
- Investigation status management.
- Internal investigation notes.
- Citizen-visible progress updates.
- Investigation resolution.
- Entity intelligence and available report analysis.

### 4. Admin Portal

Provides administrative controls for managing platform access and operations.

- Administrative dashboard.
- Analyst approval and management.
- User management.
- Role-based access control.
- Audit logs.
- Administrative access management.

## How FinIntel Works

FinIntel follows an integrated workflow:

1. **Prevent:** Citizens screen suspicious UPI identifiers, website links, and supported QR contents.
2. **Report:** Citizens submit financial fraud complaints with relevant information and evidence.
3. **Investigate:** Authorised analysts review submitted reports, examine evidence, and update case statuses.
4. **Track:** Citizens monitor their reports and receive important status notifications.
5. **Manage:** Administrators oversee users, analyst access, and platform operations.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Python, FastAPI |
| Database | PostgreSQL |
| Database Migrations | Alembic |
| Authentication | JWT-based authentication |
| Password Security | Password hashing |
| API Communication | REST APIs |
| Development Environment | Visual Studio Code |
| Version Control | Git and GitHub |

## Project Structure

```text
FinIntel/
│
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── security/
│   │   └── services/
│   │
│   ├── migrations/
│   ├── docs/
│   ├── main.py
│   ├── database.py
│   ├── requirements.txt
│   ├── .env.example
│   └── alembic.ini
│
├── docs/
├── ml/
│
├── index.html
├── citizen-dashboard.html
├── style.css
├── script.js
└── .gitignore
```

## Installation and Setup

### Prerequisites

Install the following:

- Python 3.10 or later.
- PostgreSQL.
- Git.
- Visual Studio Code.

### 1. Clone the Repository

```bash
git clone https://github.com/nehagottimukkala2007-dot/FinIntel.git
```

Navigate into the project:

```bash
cd FinIntel
```

### 2. Configure the Backend

Navigate to the backend directory:

```bash
cd backend
```

Create a virtual environment:

```bash
python -m venv venv
```

Activate it on Windows:

```powershell
.\venv\Scripts\Activate
```

Install dependencies:

```bash
pip install -r requirements.txt
```

### 3. Configure Environment Variables

Create a `.env` file inside the backend directory using `.env.example` as a reference.

Configure your own:

- PostgreSQL database connection.
- Authentication and security settings.
- Email SMTP configuration, if email notifications are required.

**Never commit your actual `.env` file, passwords, API keys, or authentication secrets to GitHub.**

### 4. Configure PostgreSQL

Create a PostgreSQL database and update the database connection details in your backend environment configuration.

Run database migrations:

```bash
alembic upgrade head
```

### 5. Start the Backend

From the backend directory:

```bash
uvicorn main:app --reload
```

The backend will be available at:

```text
http://127.0.0.1:8000
```

API documentation:

```text
http://127.0.0.1:8000/docs
```

### 6. Start the Frontend

Open the root project folder in Visual Studio Code.

Use the Live Server extension to launch:

```text
index.html
```

The application will open locally in your browser.

## Security and Privacy

FinIntel incorporates security-conscious practices, including:

- Role-based access control.
- Authenticated API endpoints.
- Password hashing.
- Protected investigation workflows.
- Restricted access to internal investigation notes.
- Environment-based configuration for sensitive credentials.

The repository excludes local environment files, virtual environments, and private uploads through `.gitignore`.

## Important Limitations

- Screening results are based on available FinIntel reports and implemented warning patterns. No matching report does not guarantee that an identifier or website is safe.
- A reported association is not proof of fraud or wrongdoing.
- QR image decoding currently has a browser compatibility limitation; users can manually enter decoded QR contents.
- FinIntel does not directly block or authorise financial transactions.
- The platform is intended as a fraud-prevention and investigation support system, not a replacement for banks, payment providers, or law-enforcement authorities.

## Project Team

**Team Name: Quantum Minds**

Developed by:

- Neha
- Ruchitha
- Anvitha

## Project Domain

FinTech | Cyber Fraud Prevention | Financial Intelligence | Digital Security

## Future Scope

- Browser-compatible automatic QR image decoding.
- Integration with trusted external threat-intelligence sources.
- Advanced fraud-pattern analysis.
- Enhanced financial entity relationship visualisation.
- Expanded fraud-risk analytics.

## Repository

GitHub: https://github.com/nehagottimukkala2007-dot/FinIntel

---

**FinIntel – Making Digital Financial Transactions Safer Through Prevention, Reporting, and Intelligence.**
