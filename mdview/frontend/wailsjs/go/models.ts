export namespace main {
	
	export class BackupContent {
	    id: string;
	    createdAt: number;
	    content: string;
	    encoding: string;
	    newline: string;

	    static createFrom(source: any = {}) {
	        return new BackupContent(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.createdAt = source["createdAt"];
	        this.content = source["content"];
	        this.encoding = source["encoding"];
	        this.newline = source["newline"];
	    }
	}
	export class BackupInfo {
	    id: string;
	    createdAt: number;
	    size: number;

	    static createFrom(source: any = {}) {
	        return new BackupInfo(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.createdAt = source["createdAt"];
	        this.size = source["size"];
	    }
	}
	export class DraftInfo {
	    key: string;
	    modTime: number;

	    static createFrom(source: any = {}) {
	        return new DraftInfo(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.modTime = source["modTime"];
	    }
	}
	export class FileState {
	    exists: boolean;
	    sha256: string;
	    size: number;

	    static createFrom(source: any = {}) {
	        return new FileState(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.exists = source["exists"];
	        this.sha256 = source["sha256"];
	        this.size = source["size"];
	    }
	}
	export class ImageData {
	    b64: string;
	    mime: string;
	    size: number;
	
	    static createFrom(source: any = {}) {
	        return new ImageData(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.b64 = source["b64"];
	        this.mime = source["mime"];
	        this.size = source["size"];
	    }
	}
	export class OpenResult {
	    path: string;
	    content: string;
	    encoding: string;
	    newline: string;
	    sha256: string;
	
	    static createFrom(source: any = {}) {
	        return new OpenResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.content = source["content"];
	        this.encoding = source["encoding"];
	        this.newline = source["newline"];
	        this.sha256 = source["sha256"];
	    }
	}
	export class UpdateInfo {
	    hasUpdate: boolean;
	    latestTag: string;
	    htmlURL: string;
	
	    static createFrom(source: any = {}) {
	        return new UpdateInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hasUpdate = source["hasUpdate"];
	        this.latestTag = source["latestTag"];
	        this.htmlURL = source["htmlURL"];
	    }
	}
	export class WorkspaceEntry {
	    name: string;
	    id: string;
	    directory: boolean;

	    static createFrom(source: any = {}) {
	        return new WorkspaceEntry(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.id = source["id"];
	        this.directory = source["directory"];
	    }
	}

}

