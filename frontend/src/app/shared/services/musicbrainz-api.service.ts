import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { MusicBrainzArtist } from '../models/musicbrainz-artist';
import { ArtistRelation } from '../models/artist-relation';
import { WikidataArtistHoverInfo } from '../models/wikidata-artist-hover-info'
import { WikidataGroupHoverInfo } from '../models/wikidata-group-hover-info';
import { SearchResult } from '../models/search';
import { Album } from '../models/album';
import { Producer } from '../models/producer';
import { Production } from '../models/production';

@Injectable({
    providedIn: 'root'
})
export class MusicBrainzApiService {
    private readonly apiUrl = 'http://localhost:5081/api/music';

    constructor(private http: HttpClient) {}

    getAlbums(mbid: string): Observable<Album[]>{
        return this.http.get<Album[]>(
            `${this.apiUrl}/albums/${mbid}`
        );
    }

    getAlbumProducers(albumMbid: string): Observable<Producer[]> {
        return this.http.get<Producer[]>(
            `${this.apiUrl}/albums/${albumMbid}/producers`
        );
    }

    getProductions(artistId: string): Observable<Production[]> {
        return this.http.get<Production[]>(
            `${this.apiUrl}/productions/${artistId}`
        );
    }

    getArtist(artist: string): Observable<MusicBrainzArtist> {
        return this.http.get<MusicBrainzArtist>(
            `${this.apiUrl}/${encodeURIComponent(artist)}`
        );
    }

    getArtistRelations(mbid: string): Observable<ArtistRelation[]> {
        return this.http.get<ArtistRelation[]>(
            `${this.apiUrl}/relations/${mbid}`
        );
    }

    getWikidataArtistHoverInfo(wikidataId: string){
        return this.http.get<WikidataArtistHoverInfo>(
            `${this.apiUrl}/hover/${wikidataId}`
        );
    }

    getWikidataGroupHoverInfo(wikidataId: string){
        return this.http.get<WikidataGroupHoverInfo>(
            `${this.apiUrl}/grouphover/${wikidataId}`
        );
    }

    getSearchResult(query: string): Observable<SearchResult[]> {
        return this.http.get<SearchResult[]>(
            `${this.apiUrl}/search/${query}`
        );
    }
}