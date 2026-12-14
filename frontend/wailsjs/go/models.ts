export namespace main {
	
	export class Entry {
	    name: string;
	    path: string;
	    isDir: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Entry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.isDir = source["isDir"];
	    }
	}
	export class FileData {
	    content: string;
	    modTime: number;
	
	    static createFrom(source: any = {}) {
	        return new FileData(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.content = source["content"];
	        this.modTime = source["modTime"];
	    }
	}
	export class TerminalOutput {
	    data: string;
	    exited: boolean;
	    assistantActive: boolean;

	    static createFrom(source: any = {}) {
	        return new TerminalOutput(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.data = source["data"];
	        this.exited = source["exited"];
	        this.assistantActive = source["assistantActive"];
	    }
	}

}

