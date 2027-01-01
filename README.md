# Personal RAG

A personal RAG setup where I can query my own documents—for example:

> What was my WBC count in the December 2026 blood test?

This is a simple project to get familiar with Cloudflare services. There are still many areas to improve, especially around automation and RAG accuracy.

## Setup

1. Synced documents (PDFs) from my personal Google Drive to **R2**.
2. Created a vector database on R2 using **AI Search**.
3. Created a **Worker** to answer questions and add notes.
4. Set up **Zero Trust** to restrict login to my email address using OTP.
