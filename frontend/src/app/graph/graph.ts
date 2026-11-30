import { 
    Component, 
    AfterViewInit, 
    ViewChild, 
    ElementRef,
    Input,
    SimpleChanges
} from '@angular/core';
import Sigma from 'sigma';
import { MouseCoords, NodeDisplayData, PartialButFor } from 'sigma/types';
import { Settings } from 'sigma/settings';
import { GraphService } from '../shared/services/graph.service';
import { PlaylistService } from '../shared/services/playlist.service';
import { Track } from '../shared/models/track';
import { ChangeDetectorRef } from '@angular/core';
import Graph from 'graphology';
import { Attributes } from 'graphology-types';
import { MusicBrainzApiService } from '../shared/services/musicbrainz-api.service';
import { ArtistRelation } from '../shared/models/artist-relation';
import { WikidataArtistHoverInfo } from '../shared/models/wikidata-artist-hover-info';
import { WikidataGroupHoverInfo } from '../shared/models/wikidata-group-hover-info';
import { SearchResult } from '../shared/models/search';
import { forkJoin, of } from 'rxjs';
import { Production } from '../shared/models/production';

@Component({
  selector: 'app-graph',
  imports: [],
  templateUrl: './graph.html',
  styleUrl: './graph.css',
})
export class GraphComponent implements AfterViewInit {

  @Input() selectedResult: SearchResult | null = null;

  @ViewChild('container')
  container!: ElementRef;

  private hoverHideTimeout?: ReturnType<typeof setTimeout>;
  private hoverTimeout?: ReturnType<typeof setTimeout>;
  isHoverFading = false;
  private activeHoverNodeId?: string
  private sigma?: Sigma;
  private graph?: Graph;
  private activePathNodeIds = new Set<string>();
  activePathLabels: string[] = [];
  hoveredArtistInfo?: WikidataArtistHoverInfo;
  hoveredArtistName?: string;
  hoveredGroupInfo?: WikidataGroupHoverInfo;

  hoverX = 0;
  hoverY = 0;

  selectedTrack?: Track;

  constructor(private graphService: GraphService,
              private playlistService: PlaylistService,
              private musicbrainzApiService: MusicBrainzApiService,
              private cdr: ChangeDetectorRef //Angular service used to recognize changes in components state and the update html
  ) {}

   ngAfterViewInit(): void {
    this.playlistService.tracks$.subscribe(tracks => {
            if (tracks.length === 0) {
            return;
            }

            this.sigma?.kill();

            this.graph = this.graphService.createGraph(tracks);

            this.initializeSigma(this.graph);

            this.setupZoomLabels(this.graph, tracks);
            this.setupNodeClick(tracks);

        });
    }

    private initializeSigma(graph: Graph): void {
        this.sigma = new Sigma(
            graph,
            this.container.nativeElement, {
                    defaultDrawNodeLabel: (context, data, settings) => {
                        this.drawNodeLabel(context, data, settings);
                    }
                }
            );
        
        this.sigma.on('enterNode', ({ node, event }) => {
                this.handleEnterNodeHover(node, event);
            });

        this.sigma.on('leaveNode', () => {
            this.handleLeaveNodeHover();
        });

        this.sigma.on('clickNode', ({ node }) => {

            const nodeType =
                this.graph!.getNodeAttribute(node, 'nodeType');

            if (nodeType === 'artist') {
                this.handleArtistClick(node);

            } else if (nodeType === 'category') {
                this.handleCategoryClick(node);

            } else if (nodeType === 'album') {
                this.handleAlbumClick(node);
            }
        });

        this.sigma.on('rightClickNode', ({ node, event }) => {
            event.preventSigmaDefault();
            this.searchNodeOnGoogle(node);
        });
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['selectedResult'] && this.selectedResult) {
            this.addSearchResultToGraph(this.selectedResult);
        }
    }


    // Places label up center for tracks from playlist and up right for relation nodes
    private drawNodeLabel(
        context: CanvasRenderingContext2D,
        data: PartialButFor<NodeDisplayData, "label" | "color" | "size" | "x" | "y">,
        settings: Settings<Attributes, Attributes, Attributes>
    ): void{

        console.log('Drawing label: ', data.label);

        const nodeType = this.graph!.getNodeAttribute(data['key'], 'nodeType');

                    if (!data.label) {
                        return;
                    }

                    context.font =
                    `${settings.labelWeight} ${settings.labelSize}px ${settings.labelFont}`;

                    if (nodeType === 'track'){
                        context.textAlign = 'center';
                        context.fillText(
                        data.label,
                        data.x,
                        data.y - 15);
                    }else {
                        context.textAlign = 'left';
                        context.fillText(
                            data.label,
                            data.x + 17,
                            data.y + 3
                        );
                    }
    }

    private handleEnterNodeHover(node: string, event: MouseCoords): void{
        const nodeType = this.graph!.getNodeAttribute(
            node,
            'nodeType'
        );

          if (nodeType !== 'artist'){
            return;
          }

          if (this.hoverHideTimeout) {
            clearTimeout(this.hoverHideTimeout);
            this.hoverHideTimeout = undefined;
          }

          this.isHoverFading = false;
          
          this.activeHoverNodeId = node;
        
          const artistType = this.graph!.getNodeAttribute(
            node,
            'artistType'
          );

          if (artistType === 'Person'){
            this.hoverTimeout = setTimeout(() => {
                this.loadArtistHoverInfo(node);
            }, 300);

          } else if (artistType === 'Group'){
            this.hoverTimeout = setTimeout(() => {
                this.loadGroupHoverInfo(node);
            }, 300);
          
          }

          this.hoveredArtistInfo = undefined;
          this.hoveredGroupInfo = undefined;
          this.hoveredArtistName = undefined;

            this.hoverX = event.x;
            this.hoverY = event.y;

            this.hoveredArtistName =
                this.graph!.getNodeAttribute(node, 'label');
             
    }

    private handleLeaveNodeHover(): void {
        if (this.hoverTimeout) {
                clearTimeout(this.hoverTimeout);
                this.hoverTimeout = undefined;
            }

            this.activeHoverNodeId = undefined;

            this.hoverHideTimeout = setTimeout(() => {
                this.isHoverFading = true;
                this.cdr.detectChanges();
            }, 4000)

    }

    // Sets up zoom labels based on the camera's zoom ratio
    private setupZoomLabels(graph: Graph, tracks: Track[]): void {
    const camera = this.sigma!.getCamera();

    camera.on('updated', cameraState => {
            graph.forEachNode(node => {
            const track = tracks.find(track => track.uri === node);

            if (!track) {
                return;
            }

            const label = this.getTrackLabel(
                track,
                cameraState.ratio
            );

            graph.setNodeAttribute(node, 'label', label);
            });

            this.sigma!.scheduleRefresh();
        });
    }

    private setupNodeClick(tracks: Track[]): void {
        this.sigma!.on('clickNode', ({ node }) => {
            this.updateActivePath(node);

            const nodeType = this.graph!.getNodeAttribute(node, 'nodeType');
                console.log('Node type:', nodeType);

            const selectedTrack = tracks.find(
                track => track.uri === node
            );

            this.selectedTrack = selectedTrack;

            if (nodeType === 'track' && selectedTrack){
                this.handleTrackClick(selectedTrack, node);
            }

            if (nodeType === 'artist'){
                const source = this.graph!.getNodeAttribute(node, 'source');

                if (source === 'search') {
                    console.log('Search artist clicked: ', node);
                } else{
                    this.handleArtistClick(node);
                }
            }

            this.cdr.detectChanges();
        });
    }

    private loadArtistCategories(nodeId: string): void {

        const artistType = this.graph!.getNodeAttribute(
            nodeId,
            'artistType'
        );

        forkJoin({
            relations: this.musicbrainzApiService
                .getArtistRelations(nodeId),

            productions: artistType === 'Person'
                ? this.musicbrainzApiService.getProductions(nodeId)
                : of([])
        }).subscribe({
            next: ({ relations, productions }) => {

                const originArtistId = this.graph!.getNodeAttribute(
                    nodeId,
                    'originArtistId'
                );

                if (artistType === 'Person') {

                    const projectRelations =
                        this.getProjectRelations(relations)
                            .filter(relation =>
                                relation.artistId !== originArtistId
                            );

                    const categories = [
                        {
                            name: 'Projects',
                            relations: projectRelations
                        },
                        {
                            name: 'Productions',
                            relations: productions
                        }
                    ].filter(category =>
                        category.relations.length > 0
                    );

                    categories.forEach((category, index) => {
                        this.graphService.addCategoryNode(
                            this.graph!,
                            nodeId,
                            category.name,
                            category.relations,
                            index,
                            categories.length
                        );
                    });

                } else if (artistType === 'Group') {

                    const projectRelations =
                        this.getGroupProjectRelations(relations)
                            .filter(relation =>
                                relation.artistId !== originArtistId
                            );

                    const bandMemberRelations =
                        this.getBandMemberRelations(relations);

                    const categories = [
                        {
                            name: 'Projects',
                            relations: projectRelations
                        },
                        {
                            name: 'Band Members',
                            relations: bandMemberRelations
                        },
                        {
                            name: 'Albums',
                            relations: null
                        }
                    ].filter(category =>
                        category.name === 'Albums' ||
                        (category.relations?.length ?? 0) > 0
                    );

                    categories.forEach((category, index) => {
                        this.graphService.addCategoryNode(
                            this.graph!,
                            nodeId,
                            category.name,
                            category.relations,
                            index,
                            categories.length
                        );
                    });
                }

                this.graph!.setNodeAttribute(
                    nodeId,
                    'relationLoaded',
                    true
                );
            },
            error: error => {
                console.error('Failed to load artist categories:', error);

                this.graph!.setNodeAttribute(
                    nodeId,
                    'expanded',
                    false
                );
            }
        });
    }

        /* this.musicbrainzApiService
            .getArtistRelations(nodeId)
            .subscribe({
                next: relations => {

                    console.log('=== Artist Debug ===');

                    console.log(
                        'Artist:',
                        this.graph!.getNodeAttribute(nodeId, 'labe')
                    );

                    console.log('Artist Id:', nodeId);
                    console.log('Artist type:', artistType);
                    console.log('Total relations:', relations.length);

                    console.table(relations);

                    const originArtistId = this.graph!.getNodeAttribute(
                        nodeId,
                        'originArtistId'
                    );

                    if (artistType === 'Person') {

                        console.log(
                            'Current artist:',
                            this.graph!.getNodeAttribute(nodeId, 'label')
                        );
                        console.log('Origin artist ID:', originArtistId);
                        console.table(this.getProjectRelations(relations));

                        const projectRelations =
                            this.getProjectRelations(relations)
                                .filter(relation =>
                                    relation.artistId !== originArtistId
                                );

                        if (projectRelations.length > 0) {
                            this.graphService.addCategoryNode(
                                this.graph!,
                                nodeId,
                                'Projects',
                                projectRelations,
                                0,
                                1
                            );
                        }

                    } else if (artistType === 'Group') {

                        const projectRelations =
                            this.getGroupProjectRelations(relations)
                                .filter(relation =>
                                    relation.artistId !== originArtistId
                                );

                        const bandMemberRelations =
                            this.getBandMemberRelations(relations);

                        const categories = [
                            {
                                name: 'Projects',
                                relations: projectRelations
                            },
                            {
                                name: 'Band Members',
                                relations: bandMemberRelations
                            },
                            {
                                name: 'Albums',
                                relations: null
                            }
                        ].filter(category => 
                            category.name === 'Albums' ||
                            (category.relations?.length ?? 0) > 0 
                        );

                        categories.forEach((category, index) => {
                            this.graphService.addCategoryNode(
                                this.graph!,
                                nodeId,
                                category.name,
                                category.relations,
                                index,
                                categories.length
                            );
                        });
                    }

                    this.graph!.setNodeAttribute(
                        nodeId,
                        'relationLoaded',
                        true
                    );
                },
                error: error => {
                    console.error('Failed to load artist relations:', error);
                    this.graph!.setNodeAttribute(nodeId, 'expanded', false);
                }
            });
    } */

    private loadAlbumNodes(
        categoryNodeId: string,
        artistId: string
    ): void {

        this.musicbrainzApiService
            .getAlbums(artistId)
            .subscribe({
                next: albums => {

                    const categoryAttributes =
                        this.graph!.getNodeAttributes(categoryNodeId);

                    const artistAttributes =
                        this.graph!.getNodeAttributes(artistId);

                    const directionAngle = Math.atan2(
                        categoryAttributes['y'] - artistAttributes['y'],
                        categoryAttributes['x'] - artistAttributes['x']
                    );

                    albums.forEach((album, index) => {

                        this.graphService.addAlbumNode(
                            this.graph!,
                            categoryNodeId,
                            album,
                            index,
                            albums.length,
                            directionAngle
                        );

                        this.graph!.mergeEdge(
                            categoryNodeId,
                            album.albumId
                        );
                    });
                },
                error: error => {
                    console.error('Failed to load albums:', error);
                }
            });
    }

    private loadProducerNodes(
        categoryNodeId: string,
        albumId: string
    ): void {

        this.musicbrainzApiService
            .getAlbumProducers(albumId)
            .subscribe({
                next: producers => {

                    const parentAttributes =
                        this.graph!.getNodeAttributes(albumId);

                    const categoryAttributes =
                        this.graph!.getNodeAttributes(categoryNodeId);

                    const directionAngle = Math.atan2(
                        categoryAttributes['y'] - parentAttributes['y'],
                        categoryAttributes['x'] - parentAttributes['x']
                    );

                    producers.forEach((producer, index) => {

                        this.graphService.addArtistNode(
                            this.graph!,
                            categoryNodeId,
                            producer.artistId,
                            producer.artistName,
                            'Person',
                            index,
                            producers.length,
                            directionAngle
                        );

                        this.graphService.addArtistEdge(
                            this.graph!,
                            categoryNodeId,
                            producer.artistId
                        );
                    });
                },
                error: err => {
                    console.error('Error loading producers:', err);
                }
            });
    }

    private loadProductionNodes(nodeId: string): void {

        const productions: Production[] =
            this.graph!.getNodeAttribute(nodeId, 'relations');

        const parentNodeId =
            this.graph!.getNodeAttribute(nodeId, 'parentNodeId');

        const parentAttributes =
            this.graph!.getNodeAttributes(parentNodeId);

        const sourceAttributes =
            this.graph!.getNodeAttributes(nodeId);

        const directionAngle = Math.atan2(
            sourceAttributes['y'] - parentAttributes['y'],
            sourceAttributes['x'] - parentAttributes['x']
        );

        productions.forEach((production, index) => {

            this.graphService.addAlbumNode(
                this.graph!,
                nodeId,
                production,
                index,
                productions.length,
                directionAngle
            );

            this.graph!.mergeEdge(
                nodeId,
                production.albumId
            );
        });
    }

    private handleCategoryClick(nodeId: string): void {

        const categoryName = this.graph!.getNodeAttribute(
            nodeId,
            'label'
        );

        if (categoryName === 'Albums') {
            const artistId = this.graph!.getNodeAttribute(
                nodeId,
                'parentNodeId'
            );

            this.loadAlbumNodes(nodeId, artistId);
            return;
        }

        if (categoryName === 'Producers') {
            const albumId = this.graph!.getNodeAttribute(
                nodeId,
                'parentNodeId'
            );

            this.loadProducerNodes(nodeId, albumId);
            return;

        if (categoryName === 'Productions') {
            this.loadProductionNodes(nodeId);
            return;
}
}

        const relations: ArtistRelation[] =
            this.graph!.getNodeAttribute(nodeId, 'relations');

        const parentNodeId =
            this.graph!.getNodeAttribute(nodeId, 'parentNodeId');

        const parentAttributes =
            this.graph!.getNodeAttributes(parentNodeId);

        const sourceAttibutes =
            this.graph!.getNodeAttributes(nodeId);

        const directionAngle = Math.atan2(
            sourceAttibutes['y'] - parentAttributes['y'],
            sourceAttibutes['x'] - parentAttributes['x']
        );

        relations.forEach((relation, index) => {
            this.graphService.addArtistNode(
                this.graph!,
                nodeId,
                relation.artistId,
                relation.artistName,
                relation.artistType,
                index,
                relations.length,
                directionAngle
            );

            this.graph!.setNodeAttribute(
                relation.artistId,
                'originArtistId',
                parentNodeId
            );

            this.graphService.addArtistEdge(
                this.graph!,
                nodeId,
                relation.artistId
            );
        });

        relations.forEach(relation => {
            const attributes =
                this.graph!.getNodeAttributes(relation.artistId);

            console.log('Artist:', attributes['label']);
            console.log('Force label:', attributes['forceLabel']);
            console.log('Hidden:', attributes['hidden']);
        });
    }

    //Handles 1st click on track from uploaded playlist
    private addMemberRelationsToGraph(
        relations: ArtistRelation[],
        sourceNode: string
    ): void {
        const memberRelations = relations.filter(
            relation => 
                relation.relationType === 'member of band' ||
                relation.relationType === 'instrumental supporting musician' ||
                relation.relationType === 'conductor' ||
                relation.relationType === 'tribute'
        );

        memberRelations.forEach((relation, index) => {
            this.graphService.addArtistNode(
                this.graph!,
                sourceNode,
                relation.artistId,
                relation.artistName,
                relation.artistType,
                index,
                memberRelations.length
            );

            this.graphService.addArtistEdge(
                this.graph!,
                sourceNode,
                relation.artistId
            );
        });
    }

    //Handles 2nd click on specific band member to show relations to him/her
    private addRelationsToBandMember(
        relations: ArtistRelation[],
        sourceNode: string,
        parentNodeId: string
    ): void{

        const parentAttributes = this.graph!.getNodeAttributes(parentNodeId);
        const sourceAttibutes = this.graph!.getNodeAttributes(sourceNode);

        const directionAngle = Math.atan2(
            sourceAttibutes['y'] - parentAttributes['y'],
            sourceAttibutes['x'] - parentAttributes['x']
        );

        relations.forEach((relation, index) => {
            this.graphService.addArtistNode(
                this.graph!,
                sourceNode,
                relation.artistId,
                relation.artistName,
                relation.artistType,
                index,
                relations.length,
                directionAngle
            );

            this.graphService.addArtistEdge(
                this.graph!,
                sourceNode,
                relation.artistId
            );
        })
    }

    private addSearchResultToGraph(results: SearchResult): void {
        if (!this.graph) {
            this.graph = this.graphService.createEmptyGraph();
            this.initializeSigma(this.graph);
        }

        if (
            this.graph.order === 1 &&
            this.graph.hasNode(results.id)
        ) {
            return;
        }

        // Reset graph before starting a new exploration
        this.graph.clear();

        // Reset navigation and selected information
        this.activePathNodeIds.clear();
        this.activePathLabels = [];
        this.selectedTrack = undefined;

        this.hoveredArtistInfo = undefined;
        this.hoveredGroupInfo = undefined;
        this.hoveredArtistName = undefined;

        console.log('Graph reset. New root artist: ', results.name);

        this.graph.addNode(
            results.id,{
                label: results.name,
                x: 0,
                y: 0,
                size: 5,
                nodeType: 'artist',
                artistType: results.type,
                source: 'search',
                expanded: false,
                relationLoaded: false
            }
        );

        this.sigma!.setCustomBBox({
            x: [-0.1, 0.1],
            y: [-0.1, 0.1]
        });

        this.sigma!.getCamera().setState({
            x: 0.5,
            y: 0.5,
            ratio: 0.35
        });

        this.cdr.detectChanges();
     
    }

    private getProjectRelations(
            relations: ArtistRelation[]
        ): ArtistRelation[] {
            return relations.filter(
                relation => relation.relationType === 'member of band'
            );
    }

    private getBandMemberRelations(
        relations: ArtistRelation[]
    ): ArtistRelation[] {
        return relations.filter(
            relation => relation.relationType === 'member of band'
        );
    }

    private getGroupProjectRelations(
        relations: ArtistRelation[]
    ): ArtistRelation[] {
        return relations.filter(
            relation => relation.relationType === 'subgroup'
        )
    }
    

    private loadArtistRelations(
        selectedTrack: 
        Track,sourceNode: string
    ): void {
        this.musicbrainzApiService
            .getArtist(selectedTrack.artists)
            .subscribe(artist => {               

                this.musicbrainzApiService
                    .getArtistRelations(artist.id)
                    .subscribe(relations => {                       

                        this.addMemberRelationsToGraph(relations, sourceNode);
                    });
            });
    }

    private loadRelationByArtistId(
        artistId: string
    ): void {

        const parentNodeId = this.graph!.getNodeAttribute(
            artistId,
            'parentNodeId'
        );

        this.musicbrainzApiService
            .getArtistRelations(artistId)
            .subscribe(relations => {
                
                this.addRelationsToBandMember(
                    relations, 
                    artistId, 
                    parentNodeId);
            });
    }

    private loadArtistHoverInfo(
        wikidataId: string //Actually recieves an MBID, but backend resolves it to a wikiDataId
    ): void {
        this.musicbrainzApiService
            .getWikidataArtistHoverInfo(wikidataId)
            .subscribe(info => {
                console.log('Hover info:', info);

                if (this.activeHoverNodeId !== wikidataId) {
                    return;
                }

                this.hoveredArtistInfo = info;
                this.cdr.detectChanges();
            });
    }

    private loadGroupHoverInfo(
        wikidataId: string
    ): void {
        this.musicbrainzApiService
            .getWikidataGroupHoverInfo(wikidataId)
            .subscribe(info => {
                console.log('Group hover info: ', info)

                if (this.activeHoverNodeId !== wikidataId) {
                    return;
                }

                this.hoveredGroupInfo = info;
                this.cdr.detectChanges();
            });
    }

    private collapseNode(nodeId: string): void {
        const graph = this.graph!;

        graph.forEachNode((childNodeId, attributes) => {
            if (attributes['parentNodeId'] === nodeId) {
                graph.setNodeAttribute(childNodeId, 'hidden', true);
            }
        });
    }

    private expandNode(nodeId: string): void {
        const graph = this.graph!;

        graph.forEachNode((childNodeId, attributes) => {
            if (attributes['parentNodeId'] === nodeId) {
                graph.setNodeAttribute(childNodeId, 'hidden', false);
            }
        });
    }

    private handleTrackClick(
        selectedTrack: Track,
        nodeId: string
    ): void {
        
        const expanded =
            this.graph!.getNodeAttribute(nodeId, 'expanded');

        const relationLoaded =
        this.graph!.getNodeAttribute(nodeId, 'relationLoaded');

        if (expanded) {
            this.collapseNode(nodeId)
        } else if (relationLoaded) {
            this.expandNode(nodeId);          
        } else {
            this.loadArtistRelations(selectedTrack, nodeId);
            this.graph!.setNodeAttribute(nodeId, 'relationLoaded', true);
        }

        this.graph!.setNodeAttribute(nodeId, 'expanded', !expanded);

    }

    private handleArtistClick(nodeId: string): void {
        const expanded =
            this.graph!.getNodeAttribute(nodeId, 'expanded');

        const relationLoaded =
        this.graph!.getNodeAttribute(nodeId, 'relationLoaded');

        if (expanded) {
            this.collapseNode(nodeId);
            this.graph!.setNodeAttribute(nodeId, 'color', 'grey');
        } else if (relationLoaded) {
            this.expandNode(nodeId);
            this.graph!.setNodeAttribute(nodeId, 'color', 'green');
        } else {
            this.loadArtistCategories(nodeId);
            this.graph!.setNodeAttribute(nodeId, 'relationLoaded', true);
            this.graph!.setNodeAttribute(nodeId, 'color', 'green');
        }

        this.graph!.setNodeAttribute(nodeId, 'expanded', !expanded);
    }

    private handleAlbumClick(nodeId: string): void {

        console.log('handleAlbumclick called:', nodeId);

        const expanded = this.graph!.getNodeAttribute(
            nodeId,
            'expanded'
        );

        const relationLoaded = this.graph!.getNodeAttribute(
            nodeId,
            'relationLoaded'
        );

        if (expanded) {
            this.collapseNode(nodeId) 
            this.graph!.setNodeAttribute(nodeId, 'color', 'grey');
            

        } else if (relationLoaded) {
            this.expandNode(nodeId);
            this.graph!.setNodeAttribute(nodeId, 'color', 'green')

        } else {
            this.graphService.addCategoryNode(
                this.graph!,
                nodeId,
                'Producers',
                null,
                0,
                1
            );

            this.graph!.setNodeAttribute(nodeId, 'relationLoaded', true);
            this.graph!.setNodeAttribute(nodeId, 'color', 'green');
            
        }

        this.graph!.setNodeAttribute(nodeId, 'expanded', !expanded);
    }

    private updateActivePath(nodeId: string): void {
        const graph = this.graph!;

        this.activePathNodeIds.clear();
        this.activePathLabels = [];

        let currentNodeId: string | undefined = nodeId;

        while (currentNodeId && graph.hasNode(currentNodeId)) {
            this.activePathNodeIds.add(currentNodeId);

            const label = graph.getNodeAttribute(currentNodeId, 'label');
            this.activePathLabels.unshift(label);

            const parentNodeId: string | undefined = graph.getNodeAttribute(
                currentNodeId,
                'parentNodeId'
            );

            currentNodeId = parentNodeId;
        }

        console.log('Active path:', this.activePathNodeIds);
        console.log('Active path labels:', this.activePathLabels);
    }
   
    // Determines the label of a track based on the zoom ratio
    private getTrackLabel(track: Track, zoomRatio: number): string {
        let label = track.artists;

        if (zoomRatio < 0.2) {
        label = `${track.artists} - ${track.name}`;
        }

        if (zoomRatio < 0.05) {
        label = `${track.artists} - ${track.name} - ${track.album}`;
        }

        return label;
    }

    private searchNodeOnGoogle(nodeId: string): void {
        const label =
            this.graph!.getNodeAttribute(nodeId, 'label');

        const searchUrl = 
            `https://www.google.com/search?q=${encodeURIComponent(label)}`;

        window.open(searchUrl, '_blank');
    }
}
