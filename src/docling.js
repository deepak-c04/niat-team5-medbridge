export async function extractPdfWithDocling(bytes,{baseUrl=process.env.DOCLING_URL,apiKey=process.env.DOCLING_SERVE_API_KEY}={}){
 if(!baseUrl){const e=new Error('PDF parsing is not configured. Set DOCLING_URL to a Docling Serve endpoint.');e.status=503;throw e;}
 const form=new FormData();form.append('files',new Blob([bytes],{type:'application/pdf'}),'discharge-summary.pdf');form.append('to_formats','md');
 let response;try{response=await fetch(`${baseUrl.replace(/\/$/,'')}/v1/convert/file`,{method:'POST',headers:apiKey?{'X-Api-Key':apiKey}:{},body:form,signal:AbortSignal.timeout(60000)});}catch{const e=new Error('Document parser could not be reached.');e.status=502;throw e;}
 if(!response.ok){const e=new Error(`Document parser returned ${response.status}.`);e.status=502;throw e;}
 const data=await response.json();const text=data.document?.md_content??data.document?.text_content;if(data.status!=='success'&&data.status!=='partial_success'||typeof text!=='string'||!text.trim()){const e=new Error('Document parser returned no readable text.');e.status=502;throw e;}
 return text.slice(0,40000);
}
